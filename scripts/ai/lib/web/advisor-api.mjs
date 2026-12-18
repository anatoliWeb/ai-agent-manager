import { spawn } from "node:child_process";
import { resolveSettings } from "../context.mjs";
import { describeSession } from "../cli/inspect.mjs";
import { readSlots } from "../slots.mjs";
import { readSession } from "../state.mjs";
import { badRequest, denied, failure, reply, statusForCode } from "./respond.mjs";

const MODELS_CACHE_MS = 60_000;
const BY_VALUES = ["model", "agent", "provider", "type", "day"];
const OPTION_DIMENSIONS = ["agent", "model", "provider", "type"];
const FILTERS = ["agent", "model", "provider", "type"];
const NO_VALUE = new Set(["", "unknown", "untyped", "none", "mixed", "(none)"]);
const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9_.-]*\/[A-Za-z0-9][A-Za-z0-9_.:/-]*$/;
const PROPOSAL_ID = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,79}$/;
const MAX_TEXT = 120;
const MAX_TASKS = 100_000;

const loaders = {
  analytics: async () => (await import("../analytics.mjs")).analytics,
  recommend: async () => (await import("../advisor/recommend.mjs")).recommend,
  simulate: async () => (await import("../advisor/simulate.mjs")).simulate,
  advisor: () => import("../advisor/index.mjs"),
};

function integerIn(value, name, min, max) {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw badRequest(`"${name}" must be a whole number from ${min} to ${max}`);
  }
  return value;
}

function modelId(item) {
  if (typeof item === "string") return item;
  return item.id ?? item.model ?? (item.provider ? `${item.provider}/${item.name}` : undefined);
}

const SESSION_ID = /^ses_[A-Za-z0-9]{8,64}$/;

export function normalizeSession(session) {
  if (!session || typeof session !== "object") return undefined;
  const out = { deleted: session.deleted === true };
  if (SESSION_ID.test(String(session.id ?? ""))) out.id = session.id;
  if (typeof session.reason === "string" && session.reason !== "") {
    out.reason = session.reason.replace(/\s+/g, " ").slice(0, 200);
  }
  return out;
}

function withSession(body) {
  if (!body || typeof body !== "object" || Array.isArray(body) || !("session" in body)) return body;
  const session = normalizeSession(body.session);
  const rest = { ...body };
  delete rest.session;
  return session ? { ...rest, session } : rest;
}

export function backupNames(value) {
  if (Array.isArray(value)) return value.map(backupNames);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      key,
      key === "backup" && typeof item === "string" ? item.split(/[\\/]/).pop() : backupNames(item),
    ]),
  );
}

export function normalizeModels(result) {
  const list = Array.isArray(result) ? result : (result?.models ?? result?.allowed ?? []);
  return list
    .map((item) => ({
      id: modelId(item),
      alias: typeof item === "object" ? (item.alias ?? null) : null,
      available: typeof item === "object" ? item.available !== false : true,
    }))
    .filter((item) => typeof item.id === "string");
}

export function createAdvisorRoutes({
  ctx,
  deps,
  scrub,
  scrubDeep,
  serial,
  text,
  openCodeModels,
  runAdvisor,
}) {
  const cache = {};
  let modelCache = null;
  let modelRun = null;
  let modelsCache = null;
  let modelsFlight = null;
  let running = false;

  async function fn(name) {
    if (name === "advisor") return deps.advisor ?? (cache.advisor ??= await loaders.advisor());
    return deps[name] ?? (cache[name] ??= await loaders[name]());
  }

  function feature(name) {
    const { settings, locks } = resolveSettings(ctx);
    return {
      enabled: Boolean(settings[name]?.enabled),
      lockedBy: locks[`${name}.enabled`] ?? null,
    };
  }

  function requireAnalytics() {
    const state = feature("analytics");
    if (!state.enabled) {
      throw denied("analytics_disabled", "analytics is off", { lockedBy: state.lockedBy });
    }
  }

  function requireAdvisor() {
    const state = feature("advisor");
    if (!state.enabled) {
      throw denied("advisor_disabled", "the AI advisor is off", { lockedBy: state.lockedBy });
    }
    requireAnalytics();
  }

  async function ensureModels() {
    if (modelCache && deps.now() - modelCache.at < MODELS_CACHE_MS) return;
    modelRun ??= (async () => {
      let next;
      try {
        const result = await (deps.openCodeModels ?? openCodeModels)(ctx);
        next = result.error
          ? { at: deps.now(), set: null, reason: result.error }
          : { at: deps.now(), set: new Set(result.models), reason: null };
      } catch (error) {
        next = { at: deps.now(), set: null, reason: error.message };
      }
      modelCache = next;
      modelRun = null;
    })();
    await modelRun;
  }

  const advisorDeps = () => ({ ...deps, listModels: () => modelCache?.set ?? null });

  async function activeInfo() {
    const slots = await readSlots(ctx);
    const session = describeSession(readSession(ctx));
    return { agents: slots.active.length, supervised: session?.status === "running" };
  }

  function fromModule(result, extra = {}) {
    if (result && result.ok === false) {
      const rest = { ...result };
      delete rest.ok;
      delete rest.error;
      return failure(
        statusForCode(result.code),
        scrub(result.error ?? "request refused"),
        scrubDeep(backupNames(withSession(rest))),
      );
    }
    const body = Array.isArray(result) ? { items: result } : result;
    return reply(200, scrubDeep(backupNames(withSession({ ok: true, ...body, ...extra }))));
  }

  function period(query) {
    const now = ctx.now();
    const out = {};
    try {
      if (query.get("since")) out.since = deps.stats.parseSince(query.get("since"), now);
      if (query.get("until")) out.until = deps.stats.parseUntil(query.get("until"), now);
    } catch (error) {
      throw badRequest(error.message.replace(/ --(since|until)/, " $1"));
    }
    if (query.get("minSample")) {
      out.minSample = integerIn(Number(query.get("minSample")), "minSample", 1, 1000);
    }
    return out;
  }

  function analyticsRequest(query) {
    const by = query.get("by") ?? "model";
    if (!BY_VALUES.includes(by)) throw badRequest(`invalid "by"; use ${BY_VALUES.join(", ")}`);
    const filters = {};
    for (const name of FILTERS) {
      const value = query.get(name);
      if (value) filters[name] = value.slice(0, MAX_TEXT);
    }
    return { ...period(query), by, filters };
  }

  async function filterOptions(analytics, request) {
    const { since, until } = request;
    const options = {};
    for (const by of OPTION_DIMENSIONS) {
      const result = await analytics(ctx, { since, until, by, filters: {} });
      options[by] = (result.rows ?? [])
        .map((row) => row.key)
        .filter((key) => !NO_VALUE.has(String(key).toLowerCase()));
    }
    return options;
  }

  async function analyticsGet(_body, query) {
    requireAnalytics();
    const request = analyticsRequest(query);
    const analytics = await fn("analytics");
    const result = await analytics(ctx, request);
    const extra =
      query.get("options") === "1" ? { options: await filterOptions(analytics, request) } : {};
    return fromModule(result, extra);
  }

  async function status() {
    requireAdvisor();
    const advisor = await fn("advisor");
    const result = await advisor.advisorStatus(ctx, advisorDeps());
    const variable =
      String(ctx.env.AI_ROLE_OVERRIDES ?? "").trim() === "" ? null : "AI_ROLE_OVERRIDES";
    return fromModule(result, { activeAgents: await activeInfo(), envOverride: variable });
  }

  function startModelsFlight() {
    const controller = new AbortController();
    const { signal } = controller;
    const flight = { controller, waiters: 0, settled: false };
    flight.promise = (async () => {
      try {
        const advisor = await fn("advisor");
        const result = await advisor.allowedAdvisorModels(ctx, {
          ...advisorDeps(),
          signal,
          spawnFn: (command, args, options) => spawn(command, args, { ...options, signal }),
        });
        if (!signal.aborted) modelsCache = { at: deps.now(), result };
        return result;
      } finally {
        flight.settled = true;
        modelsFlight = null;
      }
    })();
    return flight;
  }

  async function sharedModels(clientSignal) {
    if (modelsCache && deps.now() - modelsCache.at < MODELS_CACHE_MS) return modelsCache.result;
    const flight = (modelsFlight ??= startModelsFlight());
    flight.waiters += 1;
    const leave = () => {
      flight.waiters -= 1;
      if (flight.waiters === 0 && !flight.settled) flight.controller.abort();
    };
    clientSignal?.addEventListener("abort", leave, { once: true });
    try {
      return await flight.promise;
    } finally {
      if (!clientSignal?.aborted) clientSignal?.removeEventListener("abort", leave);
      if (!clientSignal?.aborted) flight.waiters -= 1;
    }
  }

  async function models(_body, _query, _params, context = {}) {
    requireAdvisor();
    const result = await sharedModels(context.signal);
    const stored = resolveSettings(ctx).settings.advisor?.model ?? "";
    if (result?.ok === false && result.code !== "models-unavailable") return fromModule(result);
    const listed = result?.ok === false ? [] : normalizeModels(result);
    const offline = result?.ok === false;
    return reply(
      200,
      scrubDeep({
        ok: true,
        models: listed,
        stored,
        storedAvailable:
          stored === "" || offline
            ? null
            : listed.some((item) => item.id === stored && item.available),
        openCodeAvailable: !offline,
        reason: offline ? (result.reason ?? modelCache?.reason ?? null) : null,
      }),
    );
  }
  async function recommendations(_body, query) {
    requireAdvisor();
    await ensureModels();
    const recommend = await fn("recommend");
    const result = await recommend(ctx, { ...period(query), deps: advisorDeps() });
    return fromModule(result);
  }

  function bodyPeriod(body) {
    const out = {};
    for (const name of ["since", "until"]) {
      if (body[name] === undefined) continue;
      const parse = name === "since" ? deps.stats.parseSince : deps.stats.parseUntil;
      try {
        out[name] = parse(text(String(body[name]), name), ctx.now());
      } catch (error) {
        throw badRequest(error.message.replace(/ --(since|until)/, " $1"));
      }
    }
    if (body.minSample !== undefined) {
      out.minSample = integerIn(body.minSample, "minSample", 1, 1000);
    }
    return out;
  }

  async function simulateRun(body) {
    requireAdvisor();
    const request = {
      agent: text(body.agent, "agent"),
      current: text(body.current, "current"),
      alternative: text(body.alternative, "alternative"),
      tasks: integerIn(body.tasks, "tasks", 1, MAX_TASKS),
      ...bodyPeriod(body),
    };
    if (request.current === request.alternative) {
      throw badRequest("choose two different models to compare");
    }
    const simulate = await fn("simulate");
    return fromModule(await simulate(ctx, request));
  }
  async function run(body) {
    requireAdvisor();
    const action = text(body.action, "action");
    if (!["analyze", "recommend"].includes(action)) {
      throw badRequest('"action" must be analyze or recommend');
    }
    const request = { action };
    if (body.model !== undefined && body.model !== "") {
      request.model = text(body.model, "model");
      if (!MODEL_ID.test(request.model) || request.model.includes("..")) {
        throw badRequest('"model" must look like provider/model');
      }
    }
    if (running) {
      return failure(409, "an advisor request is already running", { code: "advisor_busy" });
    }
    running = true;
    try {
      const advisor = deps.advisor;
      const result = advisor
        ? await advisor.runAdvisor(ctx, request, advisorDeps())
        : await runAdvisor(request);
      return fromModule(result);
    } finally {
      running = false;
    }
  }

  function proposalId(id) {
    if (!PROPOSAL_ID.test(id) || id.includes("..")) throw badRequest("invalid proposal id");
    return id;
  }

  const confirmed = (body) => {
    if (body.confirm !== "yes") {
      throw badRequest('confirmation required: send {"confirm":"yes"}', { confirmRequired: true });
    }
  };

  async function propose(body) {
    requireAdvisor();
    await ensureModels();
    const opts = bodyPeriod(body);
    const advisor = await fn("advisor");
    return serial(async () =>
      fromModule(await advisor.createDeterministicProposal(ctx, opts, advisorDeps())),
    );
  }
  async function proposals() {
    const advisor = await fn("advisor");
    const result = await advisor.listProposals(ctx);
    const list = Array.isArray(result) ? result : (result?.proposals ?? []);
    return reply(200, scrubDeep({ ok: true, proposals: list, activeAgents: await activeInfo() }));
  }

  async function proposal(_body, _query, params) {
    const advisor = await fn("advisor");
    return fromModule(await advisor.getProposal(ctx, proposalId(params.id)));
  }

  async function preview(_body, _query, params) {
    requireAdvisor();
    await ensureModels();
    const advisor = await fn("advisor");
    const result = await advisor.previewProposal(ctx, proposalId(params.id), advisorDeps());
    return fromModule(result, { activeAgents: await activeInfo() });
  }

  const apply = (body, _query, params) => {
    requireAdvisor();
    const id = proposalId(params.id);
    confirmed(body);
    return serial(async () => {
      await ensureModels();
      const advisor = await fn("advisor");
      const options = { confirm: true, allowActive: body.allowActive === true };
      return fromModule(await advisor.applyProposal(ctx, id, options, advisorDeps()));
    });
  };

  const reject = (_body, _query, params) => {
    const id = proposalId(params.id);
    return serial(async () => fromModule(await (await fn("advisor")).rejectProposal(ctx, id)));
  };

  const rollback = (body, _query, params) => {
    const id = proposalId(params.id);
    confirmed(body);
    return serial(async () => {
      const advisor = await fn("advisor");
      return fromModule(await advisor.rollbackProposal(ctx, id, { confirm: true }, advisorDeps()));
    });
  };

  const pattern = (method, source, handler) => ({ method, pattern: source, handler });
  const idPart = "(?<id>[^/]+)";

  return {
    exact: {
      "GET /analytics": analyticsGet,
      "GET /advisor/status": status,
      "GET /advisor/models": models,
      "GET /advisor/recommendations": recommendations,
      "GET /advisor/proposals": proposals,
      "POST /advisor/simulate": simulateRun,
      "POST /advisor/run": run,
      "POST /advisor/propose": propose,
    },
    patterns: [
      pattern("GET", new RegExp(`^/advisor/proposals/${idPart}$`), proposal),
      pattern("GET", new RegExp(`^/advisor/proposals/${idPart}/preview$`), preview),
      pattern("POST", new RegExp(`^/advisor/proposals/${idPart}/apply$`), apply),
      pattern("POST", new RegExp(`^/advisor/proposals/${idPart}/reject$`), reject),
      pattern("POST", new RegExp(`^/advisor/proposals/${idPart}/rollback$`), rollback),
    ],
  };
}

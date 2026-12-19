import { homedir } from "node:os";
import { basename } from "node:path";
import { resolveSettings, runtimeSettings } from "../context.mjs";
import { OVERRIDABLE } from "../overrides.mjs";
import { resetOverrides, setOverride, settingRows } from "../config-store.mjs";
import { defaultDeps } from "../doctor.mjs";
import { loadRegistry } from "../registry.mjs";
import { candidateChain, fullModelId } from "../router.mjs";
import { clearSlots, readLeases, readSlots } from "../slots.mjs";
import * as statsModule from "../stats.mjs";
import { assignRole, setProvider, use } from "../cli/config.mjs";
import { agentsData, profilesData, statusData } from "../cli/inspect.mjs";
import { createAdvisorRoutes } from "./advisor-api.mjs";
import { runWorkerJob } from "./jobs.mjs";
import { badRequest, failure, reply } from "./respond.mjs";
import { engineVersion } from "./runtime.mjs";

const OPENCODE_CACHE_MS = 60_000;
const SUMMARY_DAYS = 7;
const DAY_MS = 86_400_000;
const FILTER_FIELDS = ["provider", "model", "agent", "project", "session", "task"];
const MAX_TEXT = 120;

const unavailable = (reason) => ({ available: false, reason });

const WINDOWS_PATH = /\b[A-Za-z]:[\\/][^\s"'<>|*?]*/g;
const UNC_PATH = /\\\\[\w.$-]+\\[^\s"'<>|*?]*/g;
const POSIX_PATH = /(?<![\w.:/\\-])\/(?:[\w.@%+~-]+\/)+[\w.@%+~-]+/g;

export const queryOpenCodeInWorker = (ctx) => runWorkerJob(ctx, "opencode");

export function createApi(ctx, options = {}) {
  const {
    instance,
    shutdown = () => {},
    changes = () => ({ instance, seq: 0, topics: {}, at: ctx.now() }),
    deps: injected = {},
    startedAt = ctx.now(),
    version = engineVersion(),
  } = options;
  const deps = {
    ...defaultDeps,
    stats: statsModule,
    queryOpenCode: queryOpenCodeInWorker,
    now: () => Date.now(),
    ...injected,
  };
  const stats = deps.stats;
  const home = homedir();
  let queue = Promise.resolve();
  let openCodeCache = null;
  let openCodeRun = null;

  function scrub(text) {
    let out = String(text);
    for (const [path, label] of [
      [ctx.root, "<project>"],
      [home, "<home>"],
    ]) {
      if (!path) continue;
      for (const variant of new Set([
        path,
        path.replaceAll("\\", "/"),
        path.replaceAll("/", "\\"),
      ])) {
        out = out.split(variant).join(label);
      }
    }
    return out
      .replace(WINDOWS_PATH, "<path>")
      .replace(UNC_PATH, "<path>")
      .replace(POSIX_PATH, "<path>");
  }

  function scrubDeep(value) {
    if (typeof value === "string") return scrub(value);
    if (Array.isArray(value)) return value.map(scrubDeep);
    if (value && typeof value === "object") {
      return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, scrubDeep(item)]));
    }
    return value;
  }

  const serial = (task) => {
    const run = queue.then(task, task);
    queue = run.catch(() => {});
    return run;
  };

  function fromCommand(result) {
    const status = result.code === 0 ? 200 : result.code === 2 ? 400 : 500;
    return reply(status, scrubDeep({ ...result.data, ok: result.code === 0 }));
  }

  const text = (value, name) => {
    if (typeof value !== "string" || value === "" || value.length > MAX_TEXT) {
      throw badRequest(`"${name}" must be a non-empty text of at most ${MAX_TEXT} characters`);
    }
    return value;
  };

  function requireConfirm(body) {
    if (body.confirm !== "yes") {
      throw badRequest('confirmation required: send {"confirm":"yes"}', { confirmRequired: true });
    }
  }

  function statsQuery(query) {
    const now = ctx.now();
    const out = { filters: {} };
    try {
      if (query.get("since")) out.since = stats.parseSince(query.get("since"), now);
      if (query.get("until")) out.until = stats.parseUntil(query.get("until"), now);
    } catch (error) {
      throw badRequest(error.message.replace(/ --(since|until)/, " $1"));
    }
    const by = query.get("by") ?? "model";
    if (!stats.GROUPS.includes(by)) {
      throw badRequest(`invalid "by"; use ${stats.GROUPS.join(", ")}`);
    }
    out.by = by;
    for (const field of FILTER_FIELDS) {
      const value = query.get(field);
      if (value) out.filters[field] = value.slice(0, MAX_TEXT);
    }
    return out;
  }

  async function openCodeData() {
    if (openCodeCache && deps.now() - openCodeCache.at < OPENCODE_CACHE_MS) {
      return openCodeCache.value;
    }
    openCodeRun ??= (async () => {
      let value;
      try {
        value = shapeOpenCode(await deps.queryOpenCode(ctx));
      } catch (error) {
        const reason = scrub(error.message);
        value = { providers: unavailable(reason), models: unavailable(reason) };
      }
      openCodeCache = { at: deps.now(), value };
      openCodeRun = null;
      return value;
    })();
    return openCodeRun;
  }

  function shapeOpenCode({ providers, models }) {
    return {
      providers: providers.error
        ? unavailable(scrub(providers.error))
        : {
            available: true,
            items: providers.providers.map((item) => ({
              key: item.key,
              opencode: item.opencode,
              loggedIn: item.loggedIn,
            })),
          },
      models: models.error
        ? unavailable(scrub(models.error))
        : {
            available: true,
            items: models.aliases.map((item) => ({
              alias: item.alias,
              provider: item.provider,
              model: item.model,
              tier: item.tier,
              listed: item.listed,
            })),
          },
    };
  }

  async function statsSummary() {
    try {
      const view = stats.statsView(ctx, {
        since: ctx.now() - SUMMARY_DAYS * DAY_MS,
        by: "day",
      });
      return {
        available: true,
        days: SUMMARY_DAYS,
        enabled: view.enabled,
        lockedBy: view.lockedBy,
        records: view.records,
        totals: view.totals,
      };
    } catch (error) {
      return unavailable(scrub(error.message));
    }
  }

  async function overview() {
    const status = statusData(ctx);
    const slots = await readSlots(ctx);
    const runtime = runtimeSettings(ctx);
    return reply(200, {
      ...scrubDeep({
        ok: true,
        version,
        mode: runtime.mode,
        profile: {
          configured: status.configuredProfile,
          effective: status.effectiveProfile,
          degraded: Boolean(status.degraded),
          paused: Boolean(status.paused),
          error: status.error ?? null,
        },
        agents: { active: slots.active.length, max: slots.limit },
        queue: { waiting: slots.queue.length, waitSeconds: runtime.agentQueueSeconds },
        providers: status.providers ?? [],
        session: status.session ?? null,
        stats: await statsSummary(),
      }),
      project: { name: basename(ctx.root) },
    });
  }

  async function agents() {
    const registry = loadRegistry(ctx);
    const { settings } = resolveSettings(ctx);
    const profile = registry.profiles[settings.profile];
    const status = statusData(ctx);
    const slots = await readSlots(ctx);
    const base = agentsData(ctx);
    const manual = settings.roleOverrides ?? {};
    const aliasInfo = (alias) => ({ alias, model: fullModelId(registry, alias) });
    const active = base.active.map((role) => {
      const assigned = profile?.roles?.[role.id] ?? null;
      const chosen = manual[role.id] ?? assigned;
      let fallback = [];
      try {
        if (profile && chosen) fallback = candidateChain(registry, profile, chosen).slice(1);
      } catch {
        fallback = [];
      }
      const effective = status.roles?.find((item) => item.role === role.id) ?? null;
      return {
        id: role.id,
        name: role.name,
        description: role.description,
        mode: role.mode,
        assigned,
        manual: manual[role.id] ?? null,
        effective: effective && {
          state: effective.status,
          alias: effective.alias,
          model: effective.model,
          provider: effective.provider,
          variant: effective.variant,
          fallback: effective.primary === false,
        },
        fallback: fallback.map(aliasInfo),
        busy: slots.active.filter((entry) => entry.agent === role.id).length,
      };
    });
    const allowed = Object.entries(registry.models.aliases)
      .filter(([, entry]) => profile?.allowedProviders.includes(entry.provider))
      .map(([alias, entry]) => ({
        alias,
        provider: entry.provider,
        tier: entry.tier,
        model: fullModelId(registry, alias),
      }));
    return reply(
      200,
      scrubDeep({
        ok: true,
        profile: settings.profile,
        active,
        inactive: base.inactive,
        allowed,
        lockedBy: ctx.env.AI_ROLE_OVERRIDES ? "AI_ROLE_OVERRIDES" : null,
      }),
    );
  }

  async function profiles() {
    const registry = loadRegistry(ctx);
    const data = profilesData(ctx);
    const status = statusData(ctx);
    const providers = (status.providers ?? []).map((provider) => {
      const envName = registry.providers.providers[provider.key]?.enabledEnv;
      return { ...provider, lockedBy: envName && ctx.env[envName] ? envName : null };
    });
    return reply(
      200,
      scrubDeep({
        ok: true,
        configured: data.configured,
        effective: status.effectiveProfile ?? null,
        profiles: data.profiles,
        providers,
        lockedBy: {
          profile: ctx.env.AI_PROFILE ? "AI_PROFILE" : null,
          providers: ctx.env.AI_DISABLED_PROVIDERS ? "AI_DISABLED_PROVIDERS" : null,
        },
      }),
    );
  }

  function statsGet(query) {
    const request = statsQuery(query);
    const view = stats.statsView(ctx, request);
    return reply(200, { ok: true, groups: stats.GROUPS, ...view });
  }

  function statsExport(query) {
    const request = statsQuery(query);
    const format = query.get("format") ?? "json";
    if (!stats.EXPORT_FORMATS.includes(format)) {
      throw badRequest(`invalid "format"; use ${stats.EXPORT_FORMATS.join(", ")}`);
    }
    const content = stats.exportStats(ctx, { ...request, format });
    return {
      status: 200,
      text: content,
      type: format === "csv" ? "text/csv; charset=utf-8" : "application/json; charset=utf-8",
      filename: `statistics.${format}`,
    };
  }

  async function slots() {
    const status = statusData(ctx);
    const current = await readSlots(ctx);
    const leases = await readLeases(ctx);
    const runtime = runtimeSettings(ctx);
    return reply(
      200,
      scrubDeep({
        ok: true,
        mode: runtime.mode,
        limit: current.limit,
        active: current.active.map(({ sessionId, agent, root, parentId, ageMs }) => ({
          sessionId,
          agent,
          root,
          parentId,
          ageMs,
        })),
        queue: current.queue,
        leases: leases.map(({ key, agent, sessionId, ageMs }) => ({
          key,
          agent,
          sessionId,
          ageMs,
        })),
        settings: {
          agentQueueSeconds: runtime.agentQueueSeconds,
          fileLeases: Boolean(runtime.fileLeases),
          leaseSeconds: runtime.leaseSeconds,
        },
        session: status.session ?? null,
        blocks: {
          providers: (status.providers ?? [])
            .filter((provider) => provider.status === "open")
            .map(({ key, cooldownRemainingMs, lastClass }) => ({
              key,
              cooldownRemainingMs,
              lastClass,
            })),
          models: status.unavailableModels ?? [],
        },
      }),
    );
  }

  function settings() {
    const schema = Object.fromEntries(
      Object.entries(OVERRIDABLE).map(([key, rule]) => [
        key,
        { ...rule, ...(rule.pattern ? { pattern: rule.pattern.source } : {}) },
      ]),
    );
    return reply(200, { ok: true, rows: settingRows(ctx), schema });
  }

  function features() {
    const { settings: current, locks } = resolveSettings(ctx);
    const one = (name) => ({
      enabled: Boolean(current[name]?.enabled),
      lockedBy: locks[`${name}.enabled`] ?? null,
    });
    return reply(200, { ok: true, analytics: one("analytics"), advisor: one("advisor") });
  }

  const routes = {
    "GET /health": () => reply(200, { ok: true, instance, version }),
    "GET /features": features,
    "GET /changes": () => reply(200, { ok: true, ...changes() }),
    "GET /overview": overview,
    "GET /opencode": async () => reply(200, { ok: true, ...(await openCodeData()) }),
    "GET /agents": agents,
    "GET /profiles": profiles,
    "GET /stats": (_body, query) => statsGet(query),
    "GET /stats/export": (_body, query) => statsExport(query),
    "GET /slots": slots,
    "GET /settings": settings,
    "POST /agents/assign": (body) =>
      serial(async () => {
        const clear = body.clear === true;
        const role = body.role === undefined && clear ? undefined : text(body.role, "role");
        const alias = clear ? undefined : text(body.alias, "alias");
        return fromCommand(await assignRole(ctx, { role, alias, clear, deps }));
      }),
    "POST /profiles/use": (body) =>
      serial(async () => fromCommand(await use(ctx, { name: text(body.name, "name"), deps }))),
    "POST /providers/set": (body) =>
      serial(async () =>
        fromCommand(
          await setProvider(ctx, {
            action: text(body.action, "action"),
            name: text(body.name, "name"),
            deps,
          }),
        ),
      ),
    "POST /settings/set": (body) =>
      serial(async () => {
        const key = text(body.key, "key");
        if (!["string", "number", "boolean"].includes(typeof body.value)) {
          throw badRequest('"value" must be text, a number or true or false');
        }
        const result = setOverride(ctx, key, body.value);
        if (!result.ok) {
          return failure(result.locked ? 409 : 400, scrub(result.error), {
            locked: result.locked ?? null,
          });
        }
        return reply(200, { ...result, restartNeeded: key.startsWith("web.") });
      }),
    "POST /settings/reset": (body) =>
      serial(async () => {
        const keys = body.key === undefined ? [] : [text(body.key, "key")];
        if (keys.length === 0) requireConfirm(body);
        if (keys.some((key) => !Object.hasOwn(OVERRIDABLE, key))) {
          throw badRequest(`"${keys[0]}" is not a setting that can be reset`);
        }
        return reply(200, resetOverrides(ctx, keys));
      }),
    "POST /stats/clear": (body) =>
      serial(async () => {
        requireConfirm(body);
        return reply(200, { ok: true, ...(await stats.clearStats(ctx)) });
      }),
    "POST /slots/clear": (body) =>
      serial(async () => {
        requireConfirm(body);
        return reply(200, { ok: true, removed: await clearSlots(ctx) });
      }),
    "POST /shutdown": () => ({ status: 200, body: { ok: true }, after: shutdown }),
  };

  const advisor = createAdvisorRoutes({
    ctx,
    deps,
    scrub,
    scrubDeep,
    serial,
    text,
    openCodeModels: () => runWorkerJob(ctx, "models"),
    runAdvisor: (request) => runWorkerJob(ctx, "advisor-run", request),
  });
  Object.assign(routes, advisor.exact);

  function findHandler(method, route) {
    const exact = routes[`${method} ${route}`];
    if (exact) return { handler: exact, params: {} };
    for (const entry of advisor.patterns) {
      if (entry.method !== method) continue;
      const match = entry.pattern.exec(route);
      if (match) return { handler: entry.handler, params: match.groups };
    }
    return null;
  }

  function routeKnown(route) {
    return (
      Object.keys(routes).some((key) => key.endsWith(` ${route}`)) ||
      advisor.patterns.some((entry) => entry.pattern.test(route))
    );
  }

  async function handle(method, route, query, body, context = {}) {
    const found = findHandler(method, route);
    if (!found) {
      return routeKnown(route) ? failure(405, "method not allowed") : failure(404, "not found");
    }
    try {
      return await found.handler(body, query, found.params, context);
    } catch (error) {
      if (error.status) return failure(error.status, scrub(error.message), error.extra);
      return failure(500, scrub(error.message));
    }
  }

  return {
    handle,
    startedAt,
    close() {
      openCodeCache = null;
    },
  };
}

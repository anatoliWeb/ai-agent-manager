// Supervised mode: runs one OpenCode server per assignment, watches the session through the
// adapter's normalized events, and switches model/provider outside the AI session.
// Everything that depends on the OpenCode API lives in ./adapter/*.
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { resolveAdapter } from "./adapter/index.mjs";
import { applyConfiguration, loadAll } from "./apply.mjs";
import { classifyError } from "./classify.mjs";
import { detectVersion } from "./doctor.mjs";
import { canSwitch, newTask, noteProviderFailure, noteSwitch, providerStatus } from "./health.mjs";
import { buildInvocation, resolveLauncher, withForwardedSettings } from "./opencode.mjs";
import { recordUsage } from "./stats.mjs";
import { providerKeyFor, recordProviderFailure, recordProviderSuccess } from "./record.mjs";
import { redact } from "./redact.mjs";
import { startServer } from "./server.mjs";
import { logEvent, readSession, readState, updateSession } from "./state.mjs";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const silentIo = { out() {}, err() {} };
const MAX_ROUNDS = 8;
const PROVIDER_CLASSES = new Set(["quota", "rate_limit", "auth", "network", "timeout", "server"]);

function processAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
}

const safeId = (value) =>
  String(value ?? "")
    .replace(/[^\w.:@/+-]/g, "_")
    .slice(0, 80);

export async function markStep(ctx, rawId, note = "") {
  const id = safeId(rawId);
  return updateSession(ctx, (session) => {
    if (!session.completed.some((step) => step.id === id)) {
      session.completed.push({ id, note: redact(note, 200), at: ctx.now() });
    }
    return session.completed.length;
  });
}

export async function isMarked(ctx, rawId) {
  const id = safeId(rawId);
  const session = readSession(ctx);
  return Boolean(session?.completed?.some((step) => step.id === id));
}

function gitLines(root, args, limit = 1) {
  return new Promise((resolve) => {
    const child = spawn("git", args, { cwd: root, stdio: ["ignore", "pipe", "ignore"] });
    let out = "";
    const timer = setTimeout(() => {
      child.kill();
      resolve([]);
    }, 20000);
    child.stdout.on("data", (chunk) => {
      out += chunk.toString("utf8");
    });
    child.once("error", () => {
      clearTimeout(timer);
      resolve([]);
    });
    child.once("exit", (code) => {
      clearTimeout(timer);
      resolve(code === 0 ? out.split(/\r?\n/).filter(Boolean).slice(0, limit) : []);
    });
  });
}

async function commitsSince(root, head) {
  if (!head || !/^[0-9a-f]{7,64}$/i.test(head)) return [];
  return gitLines(root, ["log", "--oneline", "--no-decorate", `${head}..HEAD`], 10);
}

export function continuePrompt({ reason, completed, changed, commits = [], notes = [] }) {
  const lines = [
    "Continue the interrupted task in this session.",
    reason ? `The previous model request failed (${reason}).` : "The previous run was interrupted.",
    "Before acting, read the conversation and the working tree (git status) to see what is already done.",
    "Do not repeat finished work or side effects (commits, migrations, external requests).",
  ];
  if (completed.length > 0) {
    lines.push(`Steps recorded as completed: ${completed.map((s) => s.id).join(", ")}.`);
  }
  if (commits.length > 0) lines.push(`Commits made since the run started:\n${commits.join("\n")}`);
  if (changed.length > 0) lines.push(`Files changed so far (git status):\n${changed.join("\n")}`);
  if (notes.length > 0) {
    lines.push(`Also read ${notes.join(" and ")} for the cycle plan and the recorded results.`);
  }
  lines.push("Continue from the first unfinished step and report what you did.");
  return lines.join("\n");
}

function overlayHash(ctx) {
  return existsSync(ctx.paths.overlay)
    ? createHash("sha256").update(readFileSync(ctx.paths.overlay)).digest("hex")
    : "none";
}

async function driveAttempt({
  server,
  adapter,
  sessionId,
  role,
  entry,
  text,
  ctx,
  settings,
  registry,
  stallMs,
  toolStallMs,
  control,
}) {
  const driver = adapter.createDriver(server.client);
  const providerID = registry.providers.providers[entry.provider].opencode;
  const modelID = entry.model.slice(providerID.length + 1);
  const rootId = sessionId ?? (await driver.createSession(`ai-agent ${role}`));
  await updateSession(ctx, (session) => {
    session.sessionId = rootId;
  });
  const family = new Set([rootId]);
  const models = new Map();
  const successes = new Map();
  const ownAborts = new Set();
  const activeTools = new Set();
  let outcome = null;
  let sawWork = false;
  let permissionStuck = false;
  let lastModel = null;
  let isOpen = false;
  const retryLimit =
    Number.isInteger(settings.maxRetries) && settings.maxRetries >= 0 ? settings.maxRetries : 2;
  let lastActivity = Date.now();
  let settle;
  const done = new Promise((resolve) => {
    settle = resolve;
  });
  const finish = (value) => {
    if (outcome) return;
    outcome = value;
    settle();
  };
  const abortFamily = async () => {
    for (const id of family) {
      ownAborts.add(id);
      try {
        await driver.abort(id);
      } catch {
        // already idle or gone
      }
    }
  };

  const failure = (sessionID, error, kind, extra = {}) => {
    const modelInfo =
      models.get(sessionID) ?? (sessionID === rootId ? { providerID, modelID } : null);
    const classification = classifyError(error);
    if (classification.class === "aborted" && (ownAborts.has(sessionID) || control.stopping))
      return;
    finish({
      kind,
      sessionID,
      child: sessionID !== rootId,
      classification,
      model: modelInfo,
      unattributed: !modelInfo,
      ...extra,
    });
  };

  const handle = (event) => {
    switch (event.kind) {
      case "session-created":
        if (event.parentId && family.has(event.parentId)) family.add(event.sessionId);
        break;
      case "assistant":
        if (!family.has(event.sessionId)) break;
        sawWork = true;
        if (event.providerID && event.modelID) {
          const known = { providerID: event.providerID, modelID: event.modelID };
          models.set(event.sessionId, known);
          lastModel = { ...known, sessionId: event.sessionId };
        }
        if (event.error) failure(event.sessionId, event.error, "error");
        else if (event.completed && event.providerID) {
          successes.set(`${event.providerID}/${event.modelID}`, {
            providerID: event.providerID,
            modelID: event.modelID,
          });
        }
        break;
      case "error": {
        const sessionID = event.sessionId ?? rootId;
        if (family.has(sessionID)) failure(sessionID, event.error, "error");
        break;
      }
      case "busy":
        if (family.has(event.sessionId)) sawWork = true;
        break;
      case "retry": {
        if (!family.has(event.sessionId)) break;
        sawWork = true;
        if (event.attempt > retryLimit) {
          const plain = { name: "RetryStatus", message: event.message };
          const classification = classifyError(plain);
          const keep =
            PROVIDER_CLASSES.has(classification.class) ||
            classification.class === "model_unavailable";
          const effective = keep
            ? classification
            : { ...classification, class: "server", scope: "provider" };
          failure(event.sessionId, plain, "retry-exhausted", { classification: effective });
        }
        break;
      }
      case "idle":
        if (event.sessionId === rootId && sawWork) finish({ kind: "done" });
        break;
      case "tool":
        if (!family.has(event.sessionId)) break;
        sawWork = true;
        if (event.status === "pending" || event.status === "running") activeTools.add(event.callId);
        else activeTools.delete(event.callId);
        break;
      case "permission":
        if (!family.has(event.sessionId)) break;
        logEvent(ctx, "permission-rejected", {
          session: event.sessionId,
          permission: event.permission,
          patterns: event.patterns.map((pattern) => redact(pattern, 80)),
        });
        driver.rejectPermission(event.sessionId, event.id).catch((error) => {
          permissionStuck = true;
          logEvent(ctx, "permission-reject-failed", {
            session: event.sessionId,
            message: redact(error.message, 160),
          });
        });
        break;
      default:
        break;
    }
  };

  const streamAbort = new AbortController();
  let resolveReady;
  const ready = new Promise((resolve) => {
    resolveReady = resolve;
  });
  const opened = () => {
    isOpen = true;
    resolveReady();
  };
  const consumer = (async () => {
    try {
      for await (const event of driver.events(streamAbort.signal, opened)) {
        if (event.kind !== "heartbeat") lastActivity = Date.now();
        handle(event);
      }
      finish({ kind: "server-lost" });
    } catch (error) {
      if (!streamAbort.signal.aborted)
        finish({ kind: "server-lost", detail: redact(error.message, 160) });
    }
  })();
  const watchdog = setInterval(() => {
    const limit = activeTools.size > 0 ? toolStallMs : stallMs;
    if (control.stopping) finish({ kind: "stopped" });
    else if (Date.now() - lastActivity > limit) {
      if (permissionStuck) finish({ kind: "permission-stuck" });
      else if (activeTools.size > 0) finish({ kind: "tool-stalled" });
      else {
        finish({
          kind: "stalled",
          model: lastModel,
          child: Boolean(lastModel && lastModel.sessionId !== rootId),
          sessionID: lastModel?.sessionId,
        });
      }
    }
  }, 500);

  try {
    let readyTimer;
    await Promise.race([
      ready,
      done,
      new Promise((resolve) => {
        readyTimer = setTimeout(resolve, 15000);
      }),
    ]);
    clearTimeout(readyTimer);
    if (!outcome && !isOpen) {
      finish({ kind: "server-lost", detail: "the event stream did not open" });
    }
    if (!outcome && control.stopping) finish({ kind: "stopped" });
    if (!outcome) {
      await driver.prompt(rootId, { role, providerID, modelID, variant: entry.variant, text });
      lastActivity = Date.now();
    }
    await done;
    if (outcome.kind !== "done") await abortFamily();
    let finalText = "";
    if (outcome.kind === "done") {
      try {
        finalText = await driver.lastAssistantText(rootId);
      } catch {
        finalText = "";
      }
    }
    return { ...outcome, sessionId: rootId, successes: [...successes.values()], text: finalText };
  } finally {
    clearInterval(watchdog);
    streamAbort.abort();
    await consumer.catch(() => {});
  }
}

function result(status, extra = {}) {
  return { status, sessionId: null, effectiveProfile: null, switches: [], message: "", ...extra };
}

async function supervise(ctx, opts) {
  const io = opts.io ?? silentIo;
  const sleepFn = opts.sleep ?? sleep;
  const { registry, settings } = loadAll(ctx);
  const role = opts.role ?? registry.agents.roleDefaults.primaryRole;
  if (!registry.agents.agents[role]?.active) {
    return result("failed", { message: `role "${role}" is not an active role` });
  }
  const launcher = resolveLauncher(settings, ctx.env);
  if (!launcher.ok) return result("failed", { message: launcher.reason });
  const picked = resolveAdapter({
    version: detectVersion(ctx, launcher),
    override: opts.adapter ?? settings.openCode.adapter ?? "",
  });
  if (!picked.ok) return result("failed", { message: picked.reason });
  const adapter = picked.adapter;
  if (picked.warning) io.out(`[ai-agent] ${picked.warning}`);
  const stallMs = (opts.stallSeconds ?? settings.openCode.stallSeconds ?? 300) * 1000;
  const toolStallMs = Math.max(stallMs, (settings.openCode.toolStallSeconds ?? 1800) * 1000);
  const task =
    opts.task && typeof opts.task === "object"
      ? opts.task
      : newTask(safeId(opts.taskId ?? opts.task ?? `task-${ctx.now()}`), ctx.now());
  const startHead = (await gitLines(ctx.root, ["rev-parse", "HEAD"]))[0] ?? null;
  const claim = await updateSession(ctx, (s) => {
    const sameOs = !s.os || s.os === process.platform;
    const live = ["starting", "running", "switching"].includes(s.status) && s.pid && sameOs;
    if (live && processAlive(s.pid)) return { ok: false, pid: s.pid };
    if (!opts.resumed && !opts.keepRecord) {
      s.cycle = opts.cycle ? safeId(opts.cycle) : null;
      s.sessionId = opts.sessionId ?? null;
      s.completed = [];
      s.promptFile = opts.promptFile ?? null;
      s.gitHead = startHead;
      s.previousModel = null;
      s.currentModel = null;
      s.reason = null;
    }
    s.status = "starting";
    s.pid = process.pid;
    s.os = process.platform;
    s.agent = role;
    s.task = task.id;
    return { ok: true };
  });
  if (!claim.ok) {
    return result("failed", {
      sessionId: opts.sessionId ?? null,
      message: `another run is active (pid ${claim.pid}); wait for it or stop it first`,
    });
  }
  const control = { stopping: false };
  const onSignal = () => {
    control.stopping = true;
  };
  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);

  let sessionId = opts.sessionId ?? null;
  let server = null;
  let serverOverlay = null;
  let sameRetries = 0;
  let reason = opts.reason ?? null;
  const promptText = opts.prompt;
  let previousModel = null;
  const switches = [];

  const stopServer = async () => {
    if (server) {
      await server.stop();
      server = null;
    }
  };

  try {
    for (let round = 0; ; round += 1) {
      const applied = await applyConfiguration(ctx, {
        task,
        escalate: opts.escalate ?? [],
        adapter,
        writeRoot: false,
      });
      if (!applied.ok) {
        await updateSession(ctx, (s) => {
          s.status = "failed";
          s.reason = "configuration invalid";
        });
        return result("failed", { message: `configuration invalid: ${applied.errors.join("; ")}` });
      }
      const resolution = applied.resolution;
      const entry = resolution.roles[role];
      if (resolution.paused || entry.status !== "ok") {
        await updateSession(ctx, (s) => {
          s.status = "paused";
          s.reason = reason ?? "no allowed provider is available";
        });
        logEvent(ctx, "paused", { role, reason, effectiveProfile: resolution.effectiveProfile });
        return result("paused", {
          sessionId,
          effectiveProfile: resolution.effectiveProfile,
          switches,
          message: `paused: no allowed provider is available (${reason ?? "all providers down"}). Run "ai-agent resume" after the cooldown or after you fix the login.`,
        });
      }
      if (previousModel && previousModel !== entry.model) {
        noteSwitch(task, previousModel, entry.model, reason ?? "provider failure", ctx.now());
        switches.push({ from: previousModel, to: entry.model, reason });
        logEvent(ctx, "model-switch", {
          role,
          from: previousModel,
          to: entry.model,
          reason,
          task: task.id,
        });
        await recordUsage(ctx, {
          kind: "switch",
          session: sessionId,
          agent: role,
          from: previousModel,
          to: entry.model,
          reason,
        });
        io.out(`[ai-agent] switch ${previousModel} -> ${entry.model} (${reason})`);
      }
      await updateSession(ctx, (s) => {
        s.status = "running";
        s.pid = process.pid;
        s.os = process.platform;
        s.agent = role;
        s.previousModel = previousModel;
        s.currentModel = entry.model;
        s.reason = reason;
        s.task = task.id;
        if (opts.cycle) s.cycle = safeId(opts.cycle);
        if (opts.promptFile) s.promptFile = opts.promptFile;
      });
      io.out(
        `[ai-agent] ${role} -> ${entry.model}${entry.variant ? ` (${entry.variant})` : ""}, profile ${resolution.configuredProfile}/${resolution.effectiveProfile}`,
      );

      const hash = overlayHash(ctx);
      if (server && serverOverlay !== hash) await stopServer();
      if (!server) {
        io.out("[ai-agent] starting OpenCode server");
        server = await startServer(launcher, {
          cwd: ctx.root,
          env: ctx.env,
          startupSeconds: settings.openCode.startupSeconds ?? 240,
          hostname: settings.openCode.serverHostname ?? "127.0.0.1",
          healthPath: adapter.healthPath,
        });
        serverOverlay = hash;
      }

      if (control.stopping) {
        await updateSession(ctx, (s) => {
          s.status = "stopped";
        });
        return result("stopped", { sessionId, switches, message: "stopped by the user" });
      }
      const text =
        round === 0 && !opts.resumed
          ? promptText
          : continuePrompt({
              reason,
              completed: readSession(ctx)?.completed ?? [],
              changed: await gitLines(ctx.root, ["status", "--short"], 40),
              commits: await commitsSince(ctx.root, readSession(ctx)?.gitHead),
              notes: (settings.continuationNotes ?? []).filter((name) =>
                existsSync(join(ctx.root, name)),
              ),
            });
      if (!text) return result("failed", { message: "empty prompt" });

      const outcome = await driveAttempt({
        server,
        adapter,
        sessionId,
        role,
        entry,
        text,
        ctx,
        settings,
        registry,
        stallMs,
        toolStallMs,
        control,
      });
      sessionId = outcome.sessionId;
      await updateSession(ctx, (s) => {
        s.sessionId = sessionId;
      });

      if (outcome.kind === "done") {
        for (const info of outcome.successes) {
          await recordProviderSuccess(ctx, { providerID: info.providerID, modelID: info.modelID });
        }
        const rootProvider = registry.providers.providers[entry.provider].opencode;
        await recordProviderSuccess(ctx, {
          providerID: rootProvider,
          modelID: entry.model.slice(rootProvider.length + 1),
        });
        if (outcome.text) io.out(outcome.text);
        await updateSession(ctx, (s) => {
          s.status = "done";
          s.reason = null;
        });
        logEvent(ctx, "run-done", { role, model: entry.model, session: sessionId });
        const state = readState(ctx);
        return result("done", {
          sessionId,
          effectiveProfile: state.effectiveProfile,
          switches,
          message: "done",
        });
      }

      if (outcome.kind === "stopped") {
        await updateSession(ctx, (s) => {
          s.status = "stopped";
          s.reason = "stopped by the user";
        });
        return result("stopped", { sessionId, switches, message: "stopped by the user" });
      }

      const failedModel = outcome.model ?? {
        providerID: registry.providers.providers[entry.provider].opencode,
        modelID: entry.model.split("/").slice(1).join("/"),
      };
      const NOT_PROVIDER = {
        "permission-stuck": "a permission request could not be rejected",
        "tool-stalled": `a tool did not finish within ${Math.round(toolStallMs / 1000)}s`,
        "server-lost": `OpenCode server lost ${outcome.detail ?? ""}`.trim(),
      };
      const classification =
        outcome.kind === "stalled"
          ? { class: "timeout", scope: "provider", message: "no events from the model (stalled)" }
          : NOT_PROVIDER[outcome.kind]
            ? {
                class: "unknown",
                scope: "none",
                message: `${NOT_PROVIDER[outcome.kind]} (not a provider fault)`,
              }
            : outcome.unattributed
              ? {
                  class: "unknown",
                  scope: "none",
                  message: `a subagent failed and its model is unknown (${outcome.classification.class}); no provider was charged`,
                }
              : outcome.classification;
      reason = `${classification.class}${classification.status ? ` ${classification.status}` : ""}${outcome.child ? " (subagent)" : ""}`;
      previousModel = `${failedModel.providerID}/${failedModel.modelID}`;
      await updateSession(ctx, (s) => {
        s.status = "switching";
        s.reason = reason;
        s.previousModel = previousModel;
      });

      if (classification.scope === "none" || classification.class === "context_overflow") {
        logEvent(ctx, "run-failed", {
          class: classification.class,
          message: classification.message,
        });
        await updateSession(ctx, (s) => {
          s.status = "failed";
        });
        return result("failed", {
          sessionId,
          switches,
          message: `${classification.class}: ${classification.message} (not a provider fault; health unchanged)`,
        });
      }

      await recordProviderFailure(ctx, {
        providerID: failedModel.providerID,
        modelID: failedModel.modelID,
        error: classification,
        force: outcome.kind === "retry-exhausted" || outcome.kind === "stalled",
        agent: role,
        sessionID: outcome.sessionID ?? sessionId,
        dedupeKey: null,
      });
      const providerKey = providerKeyFor(registry, failedModel.providerID);
      const nowOpen = providerKey
        ? providerStatus(readState(ctx), providerKey, ctx.now()) === "open"
        : false;

      if (classification.scope === "provider" && !nowOpen && sameRetries < settings.maxRetries) {
        sameRetries += 1;
        const wait = Math.min(30000, 1000 * 2 ** sameRetries);
        io.out(
          `[ai-agent] ${reason}; retry ${sameRetries}/${settings.maxRetries} in ${wait / 1000}s`,
        );
        await sleepFn(wait);
        previousModel = null;
        continue;
      }
      sameRetries = 0;
      const repeated =
        providerKey &&
        classification.scope === "provider" &&
        task.failedProviders.includes(providerKey);
      if (repeated || round >= MAX_ROUNDS) {
        await updateSession(ctx, (s) => {
          s.status = "paused";
        });
        logEvent(ctx, "paused", {
          role,
          reason: "provider keeps failing after exclusion",
          task: task.id,
        });
        return result("paused", {
          sessionId,
          switches,
          message: `paused: ${reason} again after the provider was excluded for this task (no loop)`,
        });
      }
      if (providerKey && classification.scope === "provider")
        noteProviderFailure(task, providerKey);
      if (settings.autoFallback === false) {
        await updateSession(ctx, (s) => {
          s.status = "failed";
        });
        return result("failed", {
          sessionId,
          switches,
          message: `${reason}; automatic fallback is off (AI_AUTO_FALLBACK=false)`,
        });
      }
      if (!canSwitch(task, settings)) {
        await updateSession(ctx, (s) => {
          s.status = "paused";
        });
        return result("paused", {
          sessionId,
          switches,
          message: `paused: switch limit reached (${settings.maxRetries}) after ${reason}`,
        });
      }
    }
  } catch (error) {
    await updateSession(ctx, (s) => {
      s.status = "failed";
      s.reason = redact(error.message, 200);
    }).catch(() => {});
    logEvent(ctx, "run-error", { message: error.message });
    return result("failed", { sessionId, switches, message: redact(error.message, 300) });
  } finally {
    process.off("SIGINT", onSignal);
    process.off("SIGTERM", onSignal);
    await stopServer();
  }
}

export async function runSupervised(ctx, opts = {}) {
  let prompt = opts.prompt;
  if (!prompt && opts.promptFile) prompt = readFileSync(opts.promptFile, "utf8");
  if (!prompt && !opts.sessionId) return result("failed", { message: "empty prompt" });
  return supervise(ctx, { ...opts, prompt: prompt ?? null });
}

export async function resumeSession(ctx, opts = {}) {
  const session = readSession(ctx);
  if (!session) return result("failed", { message: "no session record: nothing to resume" });
  const sameOs = !session.os || session.os === process.platform;
  if (session.status === "running" && session.pid && sameOs && processAlive(session.pid)) {
    return result("failed", {
      sessionId: session.sessionId,
      message: `another run is active (pid ${session.pid})`,
    });
  }
  if (session.status === "done") {
    return result("done", {
      sessionId: session.sessionId,
      message: "the last run is already done",
    });
  }
  if (!session.sessionId) {
    if (session.promptFile && existsSync(session.promptFile)) {
      return supervise(ctx, {
        ...opts,
        role: session.agent ?? undefined,
        prompt: readFileSync(session.promptFile, "utf8"),
        promptFile: session.promptFile,
        taskId: session.task ?? undefined,
        keepRecord: true,
      });
    }
    return result("failed", { message: "the record has no session id and no prompt file" });
  }
  return supervise(ctx, {
    ...opts,
    role: session.agent ?? undefined,
    sessionId: session.sessionId,
    resumed: true,
    reason: session.reason ?? "interrupted",
    taskId: session.task ?? undefined,
  });
}

export async function interactiveRun(ctx, { role, args = [], escalate = [], io = silentIo } = {}) {
  const { registry, settings } = loadAll(ctx);
  const applied = await applyConfiguration(ctx, { escalate, writeRoot: false });
  if (!applied.ok) {
    io.err(`registry invalid: ${applied.errors.join("; ")}`);
    return 2;
  }
  if (applied.resolution.paused) {
    io.err('no allowed provider is available; see "ai-agent status"');
    return 3;
  }
  const launcher = resolveLauncher(settings, ctx.env);
  if (!launcher.ok) {
    io.err(launcher.reason);
    return 2;
  }
  const agent = role ?? registry.agents.roleDefaults.primaryRole;
  const inv = buildInvocation(launcher, ["--agent", agent, ...args], { cwd: ctx.root });
  return new Promise((resolve) => {
    const child = spawn(inv.command, inv.args, {
      ...inv.options,
      env: withForwardedSettings(ctx.env),
      stdio: "inherit",
    });
    child.once("error", (error) => {
      io.err(error.message);
      resolve(1);
    });
    child.once("exit", (code) => resolve(code ?? 0));
  });
}

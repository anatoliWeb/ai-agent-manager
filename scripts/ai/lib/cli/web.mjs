import { spawn } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { isLoopbackHost, resolveSettings, runtimeSettings } from "../context.mjs";
import { withLock } from "../fsutil.mjs";
import { translator } from "../i18n/index.mjs";
import { openBrowser } from "../web/open.mjs";
import { waitPortClosed } from "../web/ports.mjs";
import {
  fetchHealth,
  inspectPanel,
  readRuntime,
  removeRuntime,
  requestShutdown,
  takeStartError,
  writeStartError,
} from "../web/runtime.mjs";
import { runPanel } from "../web/server.mjs";
import { formatDuration } from "./format.mjs";

const ENGINE = fileURLToPath(new URL("../../ai-agent.mjs", import.meta.url));
const START_TIMEOUT_MS = 15000;
const STOP_TIMEOUT_MS = 10000;
const SILENT_WAIT_MS = 3000;
const POLL_MS = 100;
const EXIT_GRACE_MS = 2000;
const START_LOCK_MARGIN_MS = 20000;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const fail = (message, code = 2) => ({
  code,
  data: { ok: false, error: message },
  lines: [`error: ${message}`],
});

export function spawnDetachedPanel(ctx) {
  const child = spawn(process.execPath, [ENGINE, "--root", ctx.root, "web", "serve"], {
    cwd: ctx.root,
    env: ctx.env,
    detached: true,
    stdio: "ignore",
    windowsHide: true,
  });
  let exitCode = null;
  child.once("exit", (code) => {
    exitCode = code ?? -1;
  });
  child.once("error", () => {
    exitCode = -1;
  });
  child.unref();
  return { pid: child.pid, exitCode: () => exitCode };
}

function gate(ctx, t) {
  const { settings, locks } = resolveSettings(ctx);
  if (!settings.web.enabled) {
    const reason = locks["web.enabled"];
    return fail(reason ? t("web.lockedOff", { reason }) : t("web.disabled"));
  }
  if (!isLoopbackHost(settings.web.host)) {
    return fail(t("web.badHost", { host: settings.web.host }));
  }
  return null;
}

function startReason(error, t) {
  if (error.code === "EPORTBUSY") return t("web.portBusy", { port: error.port });
  if (error.code === "EPORTRANGE") {
    return t("web.portRange", { port: error.port, last: error.last });
  }
  if (error.code === "EHOST") return t("web.badHost", { host: error.host });
  if (error.code === "EOWNED") return t("web.ownedByOther", { url: error.url });
  return error.message;
}

function describe(ctx, info, reused) {
  const configuredPort = runtimeSettings(ctx).web.port;
  return {
    ok: true,
    running: true,
    reused,
    url: info.url,
    host: info.host,
    port: info.port,
    pid: info.pid,
    instance: info.instance,
    version: info.version,
    startedAt: info.startedAt,
    uptimeMs: Math.max(0, ctx.now() - info.startedAt),
    configuredPort,
    portDiffers: configuredPort !== 0 && configuredPort !== info.port,
  };
}

async function awaitSilent(ctx, tools) {
  const deadline = Date.now() + (tools.silentWaitMs ?? SILENT_WAIT_MS);
  for (;;) {
    const found = await inspectPanel(ctx, { timeoutMs: tools.healthTimeoutMs });
    if (found.state !== "silent" || Date.now() >= deadline) return found;
    await sleep(200);
  }
}

async function ensureRunning(ctx, t, tools) {
  const lock = join(ctx.paths.runtime, "web.start.lock");
  const timeoutMs = (tools.startTimeoutMs ?? START_TIMEOUT_MS) + START_LOCK_MARGIN_MS;
  try {
    return await withLock(lock, () => startLocked(ctx, t, tools), {
      timeoutMs,
      staleMs: timeoutMs + START_LOCK_MARGIN_MS,
    });
  } catch (error) {
    if (!String(error.message).startsWith("lock timeout")) throw error;
    return { failure: fail(t("web.startBusy"), 1) };
  }
}

async function startLocked(ctx, t, tools) {
  let found = await inspectPanel(ctx, { timeoutMs: tools.healthTimeoutMs });
  if (found.state === "silent") found = await awaitSilent(ctx, tools);
  if (found.state === "running") return { data: describe(ctx, found.info, true), notes: [] };
  const notes = [];
  if (found.state === "silent") notes.push(t("web.silentRetry", { pid: found.info.pid }));
  if (found.state !== "none") {
    removeRuntime(ctx);
    notes.push(t("web.staleRemoved"));
  }
  takeStartError(ctx);
  const timeoutMs = tools.startTimeoutMs ?? START_TIMEOUT_MS;
  const child = (tools.spawnServer ?? spawnDetachedPanel)(ctx);
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const info = readRuntime(ctx);
    if (info) {
      const health = await fetchHealth(info.url, tools.healthTimeoutMs);
      if (health?.instance === info.instance) {
        return { data: describe(ctx, info, false), notes };
      }
    }
    const code = child.exitCode();
    if (code !== null) {
      const reason = takeStartError(ctx) ?? t("web.startExited", { code });
      return { failure: fail(t("web.startFailed", { reason }), 1) };
    }
    if (Date.now() >= deadline) {
      const reason = t("web.startTimeout", { seconds: Math.round(timeoutMs / 1000) });
      return { failure: fail(t("web.startFailed", { reason }), 1) };
    }
    await sleep(tools.pollMs ?? POLL_MS);
  }
}

function startLines(t, data, notes) {
  const lines = [t(data.reused ? "web.alreadyRunning" : "web.started", { url: data.url })];
  if (data.portDiffers && !data.reused) {
    lines.push(t("web.portShifted", { configured: data.configuredPort, port: data.port }));
  }
  return [...notes, ...lines];
}

async function start(ctx, t, tools) {
  const blocked = gate(ctx, t);
  if (blocked) return blocked;
  const outcome = await ensureRunning(ctx, t, tools);
  if (outcome.failure) return outcome.failure;
  return { code: 0, data: outcome.data, lines: startLines(t, outcome.data, outcome.notes) };
}

async function open(ctx, t, tools, noOpen) {
  const blocked = gate(ctx, t);
  if (blocked) return blocked;
  const outcome = await ensureRunning(ctx, t, tools);
  if (outcome.failure) return outcome.failure;
  const { data } = outcome;
  const lines = startLines(t, data, outcome.notes);
  if (noOpen) return { code: 0, data: { ...data, opened: false }, lines };
  const result = await (tools.openBrowser ?? openBrowser)(data.url);
  lines.push(
    result.ok
      ? t("web.opened", { url: data.url })
      : t("web.openFailed", { reason: result.error, url: data.url }),
  );
  return { code: 0, data: { ...data, opened: result.ok }, lines };
}

async function status(ctx, t, tools) {
  const found = await inspectPanel(ctx, { timeoutMs: tools.healthTimeoutMs });
  if (found.state === "running") {
    const data = describe(ctx, found.info, true);
    const port = data.portDiffers
      ? t("web.status.portDiffers", { port: data.port, configured: data.configuredPort })
      : t("web.status.port", { port: data.port });
    return {
      code: 0,
      data,
      lines: [
        t("web.status.running"),
        t("web.status.url", { url: data.url }),
        t("web.status.pid", { pid: data.pid }),
        port,
        t("web.status.uptime", { uptime: formatDuration(data.uptimeMs) }),
      ],
    };
  }
  if (found.state === "silent") {
    return {
      code: 0,
      data: { ok: true, running: false, silent: true, pid: found.info.pid },
      lines: [t("web.status.silent", { pid: found.info.pid })],
    };
  }
  const lines = [t("web.status.stopped")];
  if (found.state !== "none") {
    removeRuntime(ctx);
    lines.push(t("web.staleRemoved"));
  }
  return { code: 0, data: { ok: true, running: false }, lines };
}

async function stop(ctx, t, tools) {
  const found = await inspectPanel(ctx, { timeoutMs: tools.healthTimeoutMs });
  const stopped = { ok: true, running: false, stopped: false };
  if (found.state === "none") {
    return { code: 0, data: stopped, lines: [t("web.notRunning")] };
  }
  if (found.state === "foreign" || found.state === "dead") {
    removeRuntime(ctx);
    return { code: 0, data: stopped, lines: [t("web.staleRemoved"), t("web.notRunning")] };
  }
  const { info } = found;
  if (found.state === "silent") {
    return {
      code: 1,
      data: { ok: false, silent: true, pid: info.pid },
      lines: [t("web.silentRetry", { pid: info.pid })],
    };
  }
  if (!(await requestShutdown(info))) return fail(t("web.stopRefused", { url: info.url }), 1);
  const closed = await waitPortClosed(info.host, info.port, {
    timeoutMs: tools.stopTimeoutMs ?? STOP_TIMEOUT_MS,
  });
  if (!closed) return fail(t("web.stopTimeout", { url: info.url }), 1);
  removeRuntime(ctx, info.instance);
  return { code: 0, data: { ...stopped, stopped: true }, lines: [t("web.stopped")] };
}

const shortMessage = (error) =>
  String(error?.message ?? error)
    .split("\n")[0]
    .slice(0, 200);

export function crashHandler({ close, exit, write }) {
  let handling = false;
  return (error) => {
    if (handling) return;
    handling = true;
    write(`web panel stopped: ${shortMessage(error)}\n`);
    Promise.resolve()
      .then(close)
      .catch(() => {})
      .finally(() => exit(1));
  };
}

async function serve(ctx, t, tools) {
  const standalone = tools.standalone !== false;
  const exit = tools.exit ?? ((code) => process.exit(code));
  const finish = (result) => {
    if (standalone) {
      process.exitCode = result.code;
      setTimeout(() => exit(result.code), EXIT_GRACE_MS).unref();
    }
    return result;
  };
  const blocked = gate(ctx, t);
  if (blocked) {
    writeStartError(ctx, blocked.data.error);
    return finish(blocked);
  }
  let panel = null;
  const crash = crashHandler({
    close: () => panel?.close(),
    exit,
    write: (line) => process.stderr.write(line),
  });
  const signals = standalone ? ["SIGINT", "SIGTERM"] : [];
  const onSignal = () => panel?.close();
  const crashEvents = standalone ? ["uncaughtException", "unhandledRejection"] : [];
  const release = () => {
    for (const signal of signals) process.off(signal, onSignal);
    for (const event of crashEvents) process.off(event, crash);
  };
  for (const signal of signals) process.once(signal, onSignal);
  for (const event of crashEvents) process.on(event, crash);
  try {
    panel = await runPanel(ctx, tools.panelOptions);
  } catch (error) {
    release();
    const reason = startReason(error, t);
    writeStartError(ctx, reason);
    return finish(fail(t("web.startFailed", { reason }), 1));
  }
  await panel.closed;
  release();
  return finish({ code: 0, data: { ok: true }, lines: [] });
}

export async function webCommand(ctx, parsed, deps = {}) {
  const t = translator(ctx);
  const tools = deps.web ?? {};
  const [action] = parsed.positionals;
  if (action === "start") return start(ctx, t, tools);
  if (action === "open") return open(ctx, t, tools, Boolean(parsed.flags["no-open"]));
  if (action === "status") return status(ctx, t, tools);
  if (action === "stop") return stop(ctx, t, tools);
  if (action === "serve") return serve(ctx, t, tools);
  return fail(t("web.unknownAction", { action }));
}

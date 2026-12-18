import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { toWslPath } from "../opencode.mjs";

export const KILL_GRACE_MS = 3000;
const MAX_OUTPUT_BYTES = 1024 * 1024;
const REMOVE_ATTEMPTS = 20;
const REMOVE_DELAY_MS = 500;

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export class RunError extends Error {
  constructor(code, message) {
    super(message ?? code);
    this.code = code;
  }
}

export async function removeFolder(dir) {
  for (let attempt = 0; attempt < REMOVE_ATTEMPTS; attempt += 1) {
    try {
      rmSync(dir, { recursive: true, force: true });
      return;
    } catch {
      await pause(REMOVE_DELAY_MS);
    }
  }
}

export async function withTempFolder(tmpRoot, task) {
  const dir = mkdtempSync(join(tmpRoot, "ai-advisor-"));
  try {
    return await task(dir);
  } finally {
    await removeFolder(dir);
  }
}

export async function stopRemote(launcher, marker, spawnFn, waits = [0]) {
  if (launcher.mode !== "wsl") return;
  for (const wait of waits) {
    if (wait > 0) await pause(wait);
    await killByTitle(launcher, marker, spawnFn);
  }
}

function killByTitle(launcher, marker, spawnFn) {
  const distro = launcher.distro ? ["-d", launcher.distro] : [];
  return new Promise((resolve) => {
    try {
      const killer = spawnFn(launcher.command, [...distro, "-e", "pkill", "-f", "--", marker], {
        stdio: "ignore",
        windowsHide: true,
      });
      const timer = setTimeout(resolve, KILL_GRACE_MS);
      const done = () => {
        clearTimeout(timer);
        resolve();
      };
      killer.once("error", done);
      killer.once("close", done);
    } catch {
      resolve();
    }
  });
}

const REMOTE_BY_DIRECTORY =
  "IFS=; d=$1; for p in /proc/[0-9]*; do [ $p/cwd -ef $d ] && kill ${p#/proc/} 2>/dev/null; done; true";

export function stopRemoteByDir(launcher, dir, spawnFn) {
  if (launcher.mode !== "wsl") return Promise.resolve();
  const distro = launcher.distro ? ["-d", launcher.distro] : [];
  const target = toWslPath(dir);
  return new Promise((resolve) => {
    try {
      const killer = spawnFn(
        launcher.command,
        [...distro, "-e", "sh", "-c", REMOTE_BY_DIRECTORY, "sh", target],
        { stdio: "ignore", windowsHide: true },
      );
      const timer = setTimeout(resolve, KILL_GRACE_MS);
      const done = () => {
        clearTimeout(timer);
        resolve();
      };
      killer.once("error", done);
      killer.once("close", done);
    } catch {
      resolve();
    }
  });
}

export function execute(invocation, { prompt = "", signal, timeoutMs, env, spawnFn, onStop }) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new RunError("aborted", "the request was cancelled"));
      return;
    }
    let child;
    try {
      child = spawnFn(invocation.command, invocation.args, {
        ...invocation.options,
        env,
        stdio: ["pipe", "pipe", "pipe"],
        windowsHide: true,
      });
    } catch (error) {
      reject(new RunError("spawn-failed", error.message));
      return;
    }
    let stdout = "";
    let size = 0;
    let settled = false;
    let pending = null;
    let grace = null;
    let cleanup = Promise.resolve();
    const finish = (settle, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(grace);
      signal?.removeEventListener("abort", onAbort);
      settle(value);
    };
    const stop = (error) => {
      if (pending) return;
      pending = error;
      child.kill();
      cleanup = Promise.resolve(onStop?.()).catch(() => {});
      grace = setTimeout(
        () => cleanup.then(() => finish(reject, Object.assign(pending, { stdout }))),
        KILL_GRACE_MS,
      );
    };
    const timer = setTimeout(
      () => stop(new RunError("timeout", `no answer within ${Math.round(timeoutMs / 1000)} s`)),
      timeoutMs,
    );
    const onAbort = () => stop(new RunError("aborted", "the request was cancelled"));
    signal?.addEventListener("abort", onAbort, { once: true });
    child.stdout.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_OUTPUT_BYTES)
        stop(new RunError("output-too-large", "the output is too large"));
      else stdout += chunk;
    });
    child.stderr.on("data", () => {});
    child.stdin.on("error", () => {});
    child.once("error", (error) => finish(reject, new RunError("spawn-failed", error.message)));
    child.once("close", (status) => {
      if (pending) cleanup.then(() => finish(reject, Object.assign(pending, { stdout })));
      else finish(resolve, { status, stdout });
    });
    child.stdin.end(prompt);
  });
}

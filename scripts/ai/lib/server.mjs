import { randomBytes } from "node:crypto";
import { createServer } from "node:net";
import { spawn } from "node:child_process";
import { isLoopbackHost } from "./context.mjs";
import { buildInvocation, withForwardedSettings } from "./opencode.mjs";
import { redact } from "./redact.mjs";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function freePort() {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

export function createClient(url, password) {
  const auth = `Basic ${Buffer.from(`opencode:${password}`).toString("base64")}`;
  async function request(method, path, body, { timeoutMs = 30000 } = {}) {
    const response = await fetch(`${url}${path}`, {
      method,
      headers: { Authorization: auth, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await response.text();
    if (!response.ok) {
      throw new Error(`${method} ${path} -> HTTP ${response.status} ${redact(text, 160)}`);
    }
    if (!text) return null;
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  }
  async function* events(path, signal, onOpen) {
    const response = await fetch(`${url}${path}`, {
      headers: { Authorization: auth, Accept: "text/event-stream" },
      signal,
    });
    if (!response.ok || !response.body) throw new Error(`GET ${path} -> HTTP ${response.status}`);
    if (onOpen) onOpen();
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return;
      buffer += decoder.decode(value, { stream: true });
      let index;
      while ((index = buffer.search(/\r?\n\r?\n/)) !== -1) {
        const block = buffer.slice(0, index);
        buffer = buffer.slice(index).replace(/^\r?\n\r?\n/, "");
        const data = block
          .split(/\r?\n/)
          .filter((line) => line.startsWith("data:"))
          .map((line) => line.slice(5).trimStart())
          .join("\n");
        if (!data) continue;
        try {
          yield JSON.parse(data);
        } catch {
          // ignore a malformed block
        }
      }
    }
  }
  return { url, request, events };
}

export async function startServer(
  launcher,
  {
    cwd,
    env = process.env,
    startupSeconds = 240,
    hostname = "127.0.0.1",
    healthPath = "/global/health",
  },
) {
  if (!isLoopbackHost(hostname) && env.AI_OPENCODE_ALLOW_REMOTE_BIND !== "1") {
    throw new Error(
      `refusing to bind the OpenCode server to "${hostname}": only loopback is allowed (a test may set AI_OPENCODE_ALLOW_REMOTE_BIND=1)`,
    );
  }
  const port = await freePort();
  const password = randomBytes(16).toString("hex");
  const forwarded = ["OPENCODE_SERVER_PASSWORD", "AI_AGENT_SUPERVISED"];
  const childEnv = withForwardedSettings(
    { ...env, OPENCODE_SERVER_PASSWORD: password, AI_AGENT_SUPERVISED: "1" },
    forwarded,
  );
  const args = ["serve", "--port", String(port), "--hostname", hostname];
  const inv = buildInvocation(launcher, args, { cwd });
  const child = spawn(inv.command, inv.args, {
    ...inv.options,
    env: childEnv,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let tail = "";
  const keep = (chunk) => {
    tail = (tail + chunk.toString("utf8")).slice(-2000);
  };
  child.stdout.on("data", keep);
  child.stderr.on("data", keep);
  let exited = null;
  child.once("exit", (code) => {
    exited = code ?? -1;
  });
  child.once("error", (error) => {
    exited = -1;
    tail += ` spawn error: ${error.message}`;
  });
  const urlHost = hostname.includes(":") && !hostname.startsWith("[") ? `[${hostname}]` : hostname;
  const url = `http://${urlHost}:${port}`;
  const client = createClient(url, password);
  const deadline = Date.now() + startupSeconds * 1000;
  for (;;) {
    if (exited !== null) {
      await stop();
      throw new Error(`opencode serve exited early (code ${exited}): ${redact(tail, 300)}`);
    }
    try {
      const health = await client.request("GET", healthPath, undefined, { timeoutMs: 2500 });
      if (exited !== null) {
        await stop();
        throw new Error(`opencode serve exited (code ${exited}) while another process answered`);
      }
      if (health === null || typeof health !== "object") {
        await stop();
        throw new Error(
          `opencode serve answered ${healthPath} with a page instead of JSON: this is not the HTTP API the adapter expects (another OpenCode generation?)`,
        );
      }
      break;
    } catch (error) {
      if (exited !== null || error.message.startsWith("opencode serve")) throw error;
      if (Date.now() > deadline) {
        await stop();
        throw new Error(
          `opencode serve did not become ready in ${startupSeconds}s: ${redact(tail, 300)}`,
          { cause: error },
        );
      }
      await sleep(400);
    }
  }
  return { client, port, stop, pid: child.pid, tail: () => redact(tail, 400) };

  async function stop() {
    if (exited === null) child.kill();
    if (launcher.mode === "wsl") {
      const killArgs = [];
      if (launcher.distro) killArgs.push("-d", launcher.distro);
      killArgs.push("-e", "pkill", "-f", `opencode serve --port ${port}`);
      await new Promise((resolve) => {
        const killer = spawn(launcher.command, killArgs, { stdio: "ignore" });
        const timer = setTimeout(() => {
          killer.kill();
          resolve();
        }, 15000);
        killer.once("exit", () => {
          clearTimeout(timer);
          resolve();
        });
        killer.once("error", () => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
    const until = Date.now() + 4000;
    while (exited === null && Date.now() < until) await sleep(50);
  }
}

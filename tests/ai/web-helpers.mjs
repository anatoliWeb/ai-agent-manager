import { request as httpRequest } from "node:http";
import { createServer } from "node:net";
import { spawnSync } from "node:child_process";
import { modelsData, providersData } from "../../scripts/ai/lib/cli/inspect.mjs";
import { runPanel } from "../../scripts/ai/lib/web/server.mjs";

export const offlineLauncher = () => ({ ok: false, reason: "opencode was not found in PATH" });

export function fakeOpenCode(calls = { count: 0 }) {
  const deps = {
    resolveLauncher: () => ({
      ok: true,
      mode: "native",
      command: "fake",
      prefix: [],
      source: "fake",
    }),
    listProviders: () => [{ name: "OpenAI", type: "oauth" }],
    listModels: () => new Set(["openai/gpt-6.3-astra"]),
  };
  return {
    calls,
    queryOpenCode: async (ctx) => {
      calls.count += 1;
      return {
        providers: providersData(ctx, { check: true, deps }),
        models: modelsData(ctx, { check: true, deps }),
      };
    },
  };
}

export function panelDeps(extra = {}) {
  return { resolveLauncher: offlineLauncher, ...fakeOpenCode(), ...extra };
}

export async function openPanel(repo, { env = {}, deps = panelDeps(), port = 0 } = {}) {
  const ctx = repo.ctx({ AI_WEB_ENABLED: "1", AI_WEB_PORT: String(port), ...env });
  const panel = await runPanel(ctx, { deps });
  return {
    ctx,
    panel,
    info: panel.info,
    url: panel.info.url,
    token: panel.info.token,
    async close() {
      await panel.close();
      await panel.closed;
    },
  };
}

export function send(url, { method = "GET", headers = {}, body, host } = {}) {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const payload =
      body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body);
    const req = httpRequest(
      {
        host: target.hostname,
        port: target.port,
        path: target.pathname + target.search,
        method,
        agent: false,
        headers: {
          ...(host ? { Host: host } : {}),
          ...(payload === undefined ? {} : { "Content-Length": Buffer.byteLength(payload) }),
          ...headers,
        },
      },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          resolve({
            status: res.statusCode,
            headers: res.headers,
            text,
            json: () => JSON.parse(text),
          });
        });
      },
    );
    req.on("error", reject);
    req.end(payload);
  });
}

export function rawPath(base, path, headers = {}) {
  return new Promise((resolve, reject) => {
    const target = new URL(base);
    const req = httpRequest(
      { host: target.hostname, port: target.port, path, method: "GET", agent: false, headers },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () =>
          resolve({ status: res.statusCode, text: Buffer.concat(chunks).toString("utf8") }),
        );
      },
    );
    req.on("error", reject);
    req.end();
  });
}

export function post(panel, path, body = {}, headers = {}) {
  return send(`${panel.url}/api${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-AAM-Token": panel.token, ...headers },
    body,
  });
}

export const get = (panel, path) => send(`${panel.url}/api${path}`);

export function occupyPort(port = 0) {
  return new Promise((resolve, reject) => {
    const sockets = new Set();
    const server = createServer((socket) => {
      sockets.add(socket);
      socket.on("error", () => {});
      socket.on("close", () => sockets.delete(socket));
    });
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      resolve({
        port: server.address().port,
        close: () =>
          new Promise((done) => {
            server.close(done);
            for (const socket of sockets) socket.destroy();
          }),
        server,
      });
    });
  });
}

export async function freePort() {
  const holder = await occupyPort();
  const { port } = holder;
  await holder.close();
  return port;
}

export function deadPid() {
  return spawnSync(process.execPath, ["-e", ""]).pid;
}

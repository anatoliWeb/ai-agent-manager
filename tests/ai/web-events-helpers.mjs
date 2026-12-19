import { request as httpRequest } from "node:http";
import { runPanel } from "../../scripts/ai/lib/web/server.mjs";
import { panelDeps } from "./web-helpers.mjs";

export const FAST = {
  heartbeatMs: 120,
  debounceMs: 20,
  coalesceMs: 150,
  pollMs: 60,
  idleMs: 150,
  minScanMs: 0,
};

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function openLive(repo, { timing = FAST, deps = panelDeps(), env = {}, events } = {}) {
  const ctx = repo.ctx({ AI_WEB_ENABLED: "1", AI_WEB_PORT: "0", ...env });
  const panel = await runPanel(ctx, { deps, events: events ?? { timing } });
  return {
    ctx,
    panel,
    url: panel.info.url,
    token: panel.info.token,
    instance: panel.info.instance,
    async close() {
      await panel.close();
      await panel.closed;
    },
  };
}

export function parseFrames(text) {
  const frames = [];
  for (const block of text.split("\n\n")) {
    if (block.trim() === "") continue;
    const frame = { data: [] };
    for (const line of block.split("\n")) {
      if (line.startsWith(":")) frame.comment = line.slice(1).trim();
      else if (line.startsWith("id: ")) frame.id = line.slice(4);
      else if (line.startsWith("event: ")) frame.event = line.slice(7);
      else if (line.startsWith("retry: ")) frame.retry = Number(line.slice(7));
      else if (line.startsWith("data: ")) frame.data.push(line.slice(6));
    }
    frames.push({
      ...frame,
      data: frame.data.length ? JSON.parse(frame.data.join("\n")) : undefined,
    });
  }
  return frames;
}

export function openStream(live, { headers = {}, path = "/api/events", host } = {}) {
  return new Promise((resolve, reject) => {
    const target = new URL(live.url);
    const req = httpRequest(
      {
        host: target.hostname,
        port: target.port,
        path,
        method: "GET",
        agent: false,
        headers: { ...(host ? { Host: host } : {}), "X-AAM-Token": live.token, ...headers },
      },
      (res) => {
        let text = "";
        const state = {
          status: res.statusCode,
          headers: res.headers,
          ended: false,
          get text() {
            return text;
          },
          get frames() {
            return parseFrames(text);
          },
          events(name) {
            return parseFrames(text).filter((frame) => frame.event === name);
          },
          async waitFor(test, timeoutMs = 3000) {
            const until = Date.now() + timeoutMs;
            while (Date.now() < until) {
              const found = test(parseFrames(text), text);
              if (found) return found;
              if (state.ended) break;
              await sleep(15);
            }
            throw new Error(`timeout waiting for the stream; received: ${JSON.stringify(text)}`);
          },
          close() {
            req.destroy();
          },
        };
        res.setEncoding("utf8");
        res.on("data", (chunk) => {
          text += chunk;
        });
        res.on("end", () => {
          state.ended = true;
        });
        res.on("close", () => {
          state.ended = true;
        });
        res.on("error", () => {
          state.ended = true;
        });
        resolve(state);
      },
    );
    req.on("error", (error) => {
      if (error.code === "ECONNRESET") return;
      reject(error);
    });
    req.end();
  });
}

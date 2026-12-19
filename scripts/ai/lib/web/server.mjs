import { randomBytes, timingSafeEqual } from "node:crypto";
import { readFileSync, realpathSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, extname, join, normalize, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { isLoopbackHost, resolveSettings, runtimeSettings } from "../context.mjs";
import { withLock } from "../fsutil.mjs";
import { createApi } from "./api.mjs";
import { createHub } from "./events.mjs";
import { hostForUrl, listenWithFallback } from "./ports.mjs";
import {
  engineVersion,
  fetchHealth,
  readRuntime,
  removeRuntime,
  writeRuntime,
} from "./runtime.mjs";

export const BODY_LIMIT = 64 * 1024;
export const LIMITS = {
  requestTimeout: 30_000,
  headersTimeout: 15_000,
  keepAliveTimeout: 5_000,
  maxConnections: 64,
};
const LANGUAGES = new Set(["auto", "en", "uk"]);
export const PUBLIC_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "web",
  "public",
);

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
};

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join("; ");

const BASE_HEADERS = {
  "Content-Security-Policy": CSP,
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "DENY",
};

function tokenMatches(given, expected) {
  const a = Buffer.from(String(given ?? ""));
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

function httpError(status, message) {
  return Object.assign(new Error(message), { status });
}

function readBody(req) {
  return new Promise((resolveBody, reject) => {
    const chunks = [];
    let size = 0;
    let failed = false;
    req.on("data", (chunk) => {
      if (failed) return;
      size += chunk.length;
      if (size > BODY_LIMIT) {
        failed = true;
        reject(httpError(413, "request body is too large"));
        return;
      }
      chunks.push(chunk);
    });
    req.once("end", () => {
      if (!failed) resolveBody(Buffer.concat(chunks).toString("utf8"));
    });
    req.once("error", reject);
  });
}

function parseJsonBody(raw) {
  if (raw.trim() === "") return {};
  let value;
  try {
    value = JSON.parse(raw);
  } catch {
    throw httpError(400, "request body is not valid JSON");
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw httpError(400, "request body must be a JSON object");
  }
  return value;
}

function send(res, status, body, headers = {}, head = false) {
  res.writeHead(status, { ...BASE_HEADERS, "Content-Length": Buffer.byteLength(body), ...headers });
  res.end(head ? undefined : body);
}

function sendJson(res, status, value, head = false) {
  send(
    res,
    status,
    JSON.stringify(value),
    { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
    head,
  );
}

export function createPanel(ctx, options = {}) {
  const {
    host = "127.0.0.1",
    port = 0,
    autoPort = true,
    publicDir = PUBLIC_DIR,
    deps,
    events = {},
    version = engineVersion(),
  } = options;
  const instance = randomBytes(8).toString("hex");
  const token = randomBytes(24).toString("base64url");
  const publicRoot = realpathSync(publicDir);
  const state = { origin: null, authority: null };
  let closing = null;

  const hub = createHub(ctx, { instance, version, ...events });
  const api = createApi(ctx, {
    instance,
    version,
    deps,
    changes: () => hub.refresh(),
    shutdown: () => close(),
  });

  const server = createServer(
    {
      requestTimeout: LIMITS.requestTimeout,
      headersTimeout: LIMITS.headersTimeout,
      keepAliveTimeout: LIMITS.keepAliveTimeout,
    },
    (req, res) => {
      handle(req, res).catch((error) => {
        if (res.headersSent) {
          res.destroy();
          return;
        }
        sendJson(res, error.status ?? 500, {
          ok: false,
          error: error.status ? error.message : "server error",
        });
      });
    },
  );
  server.requestTimeout = LIMITS.requestTimeout;
  server.headersTimeout = LIMITS.headersTimeout;
  server.keepAliveTimeout = LIMITS.keepAliveTimeout;
  server.maxConnections = LIMITS.maxConnections;

  function languageSetting() {
    try {
      const language = resolveSettings(ctx).settings.language;
      return LANGUAGES.has(language) ? language : "auto";
    } catch {
      return "auto";
    }
  }

  function serveIndex(res, head) {
    const html = readFileSync(join(publicRoot, "index.html"), "utf8")
      .replace("__AAM_TOKEN__", () => token)
      .replace("__AAM_LANGUAGE__", () => languageSetting());
    send(res, 200, html, { "Content-Type": TYPES[".html"], "Cache-Control": "no-store" }, head);
  }

  function serveStatic(res, pathname, head) {
    if (pathname === "/" || pathname === "/index.html") return serveIndex(res, head);
    let decoded;
    try {
      decoded = decodeURIComponent(pathname);
    } catch {
      throw httpError(400, "bad path");
    }
    if (decoded.includes("\0") || decoded.includes("\\")) throw httpError(404, "not found");
    const type = TYPES[extname(decoded).toLowerCase()];
    const candidate = resolve(publicRoot, normalize(decoded).replace(/^[/\\]+/, ""));
    if (!type || (candidate !== publicRoot && !candidate.startsWith(publicRoot + sep))) {
      throw httpError(404, "not found");
    }
    let real;
    try {
      real = realpathSync(candidate);
      if (!real.startsWith(publicRoot + sep) || !statSync(real).isFile())
        throw new Error("outside");
    } catch {
      throw httpError(404, "not found");
    }
    const body = readFileSync(real);
    res.writeHead(200, {
      ...BASE_HEADERS,
      "Content-Type": type,
      "Content-Length": body.length,
      "Cache-Control": "no-cache",
    });
    res.end(head ? undefined : body);
  }

  async function serveApi(req, res, url) {
    const method = req.method;
    const query = url.searchParams;
    let body = {};
    if (method === "POST") {
      if (!tokenMatches(req.headers["x-aam-token"], token)) {
        throw httpError(403, "missing or wrong token");
      }
      if (!/^application\/json\s*(;.*)?$/i.test(req.headers["content-type"] ?? "")) {
        throw httpError(415, "content type must be application/json");
      }
      if (Number(req.headers["content-length"]) > BODY_LIMIT) {
        res.setHeader("Connection", "close");
        throw httpError(413, "request body is too large");
      }
      try {
        body = parseJsonBody(await readBody(req));
      } catch (error) {
        if (error.status === 413) res.setHeader("Connection", "close");
        throw error;
      }
    }
    const route = url.pathname.slice("/api".length);
    const gone = new AbortController();
    res.once("close", () => {
      if (!res.writableEnded) gone.abort();
    });
    const result = await api.handle(method === "HEAD" ? "GET" : method, route, query, body, {
      signal: gone.signal,
    });
    if (result.text !== undefined) {
      send(
        res,
        result.status,
        result.text,
        {
          "Content-Type": result.type,
          "Content-Disposition": `attachment; filename="${result.filename}"`,
          "Cache-Control": "no-store",
        },
        method === "HEAD",
      );
      return;
    }
    sendJson(res, result.status, result.body, method === "HEAD");
    if (result.after) res.once("finish", () => setImmediate(result.after));
  }

  function serveEvents(req, res, url) {
    if (req.method !== "GET") {
      res.setHeader("Allow", "GET");
      throw httpError(405, "method not allowed");
    }
    if (url.searchParams.has("token") || !tokenMatches(req.headers["x-aam-token"], token)) {
      throw httpError(403, "missing or wrong token");
    }
    if (!hub.hasRoom()) {
      res.setHeader("Retry-After", "5");
      sendJson(res, 429, {
        ok: false,
        error: "too many open live streams",
        code: "too-many-streams",
      });
      return;
    }
    const rawEvent = String(req.headers["last-event-id"] ?? "");
    const lastEvent = /^\d+$/.test(rawEvent) ? Number(rawEvent) : Number.NaN;
    const known = req.headers["x-aam-instance"];
    req.socket.setTimeout(0);
    req.socket.setNoDelay(true);
    req.socket.setKeepAlive(true, 15_000);
    res.writeHead(200, {
      ...BASE_HEADERS,
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    res.flushHeaders();
    hub.attach(res, {
      lastEventId: Number.isSafeInteger(lastEvent) && lastEvent >= 0 ? lastEvent : undefined,
      knownInstance: typeof known === "string" && known !== "" ? known : undefined,
    });
  }

  async function handle(req, res) {
    if (String(req.headers.host).toLowerCase() !== state.authority.toLowerCase()) {
      throw httpError(403, "unexpected host");
    }
    if (!req.url.startsWith("/") || req.url.startsWith("//") || req.url.includes("\\")) {
      throw httpError(400, "bad path");
    }
    const url = new URL(req.url, state.origin);
    const isApi = url.pathname === "/api" || url.pathname.startsWith("/api/");
    const origin = req.headers.origin;
    if (origin !== undefined && (isApi || req.method === "POST") && origin !== state.origin) {
      throw httpError(403, "unexpected origin");
    }
    if (isApi) {
      const site = String(req.headers["sec-fetch-site"] ?? "").toLowerCase();
      if (site === "cross-site" || (site === "same-site" && origin !== state.origin)) {
        throw httpError(403, "request from another site");
      }
    }
    if (req.method !== "GET" && req.method !== "HEAD" && req.method !== "POST") {
      res.setHeader("Allow", "GET, HEAD, POST");
      throw httpError(405, "method not allowed");
    }
    if (url.pathname === "/api/events") return serveEvents(req, res, url);
    if (isApi) return serveApi(req, res, url);
    if (req.method === "POST") throw httpError(404, "not found");
    return serveStatic(res, url.pathname, req.method === "HEAD");
  }

  async function start() {
    if (!isLoopbackHost(host)) {
      throw Object.assign(new Error(`not a loopback address: ${host}`), { code: "EHOST", host });
    }
    const listening = await listenWithFallback(server, { host, port, autoPort });
    state.authority = `${hostForUrl(host)}:${listening.port}`;
    state.origin = `http://${state.authority}`;
    return { host, port: listening.port, requested: listening.requested, url: state.origin };
  }

  function close() {
    closing ??= (async () => {
      api.close();
      const stopped = new Promise((resolveClose) => server.close(() => resolveClose()));
      await hub.close();
      server.closeAllConnections();
      await stopped;
    })();
    return closing;
  }

  return { instance, token, server, hub, start, close };
}

async function claimRuntime(ctx, info, write) {
  const lock = join(ctx.paths.runtime, "web.write.lock");
  await withLock(lock, async () => {
    const existing = readRuntime(ctx);
    if (existing && existing.instance !== info.instance) {
      const health = await fetchHealth(existing.url, 1500);
      if (health?.instance === existing.instance) {
        throw Object.assign(new Error("another panel of this project is already running"), {
          code: "EOWNED",
          url: existing.url,
        });
      }
    }
    write(ctx, info);
  });
}

export async function runPanel(ctx, options = {}) {
  const { writeRuntime: write = writeRuntime, ...panelOptions } = options;
  const { settings } = resolveSettings(ctx);
  const web = runtimeSettings(ctx).web;
  const panel = createPanel(ctx, {
    host: settings.web.host,
    port: web.port,
    autoPort: web.autoPort !== false,
    ...panelOptions,
  });
  const address = await panel.start();
  try {
    const startedAt = ctx.now();
    const health = await fetchHealth(address.url, 3000);
    if (health?.instance !== panel.instance) {
      throw Object.assign(new Error("the panel did not answer its own health check"), {
        code: "EHEALTH",
      });
    }
    const info = {
      instance: panel.instance,
      pid: process.pid,
      host: address.host,
      port: address.port,
      url: address.url,
      root: ctx.root,
      version: health.version ?? engineVersion(),
      startedAt,
      token: panel.token,
    };
    const closed = new Promise((resolve) => panel.server.once("close", resolve)).then(() => {
      removeRuntime(ctx, panel.instance);
    });
    await claimRuntime(ctx, info, write);
    return {
      info: { ...info, requestedPort: address.requested },
      close: panel.close,
      closed,
      hub: panel.hub,
      server: panel.server,
    };
  } catch (error) {
    await panel.close();
    throw error;
  }
}

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { request as httpRequest } from "node:http";
import {
  fetchHealth,
  isPanelUrl,
  readRuntime,
  requestShutdown,
  runtimeFile,
} from "../../scripts/ai/lib/web/runtime.mjs";
import { BODY_LIMIT, LIMITS, createPanel, runPanel } from "../../scripts/ai/lib/web/server.mjs";
import { portAnswers } from "../../scripts/ai/lib/web/ports.mjs";
import { makeRepo } from "./helpers.mjs";
import { freePort, get, openPanel, panelDeps, post, rawPath, send } from "./web-helpers.mjs";

const repo = makeRepo();
let panel;

before(async () => {
  panel = await openPanel(repo);
});

after(async () => {
  await panel.close();
  repo.cleanup();
});

test("health check answers with the instance and the runtime file matches", async () => {
  const response = await get(panel, "/health");
  assert.equal(response.status, 200);
  const body = response.json();
  assert.equal(body.ok, true);
  assert.equal(body.instance, panel.info.instance);
  const stored = readRuntime(panel.ctx);
  assert.equal(stored.instance, body.instance);
  assert.equal(stored.port, panel.info.port);
  assert.equal(stored.url, panel.url);
  assert.equal(stored.host, "127.0.0.1");
  assert.equal(stored.pid, process.pid);
  assert.equal(stored.root, panel.ctx.root);
  assert.match(stored.token, /^[\w-]{20,}$/);
  assert.equal((await fetchHealth(panel.url))?.instance, body.instance);
});

test("the runtime file is private and lives in the ignored runtime folder", () => {
  assert.ok(runtimeFile(panel.ctx).includes(`${join(".opencode", "runtime")}`));
  if (process.platform !== "win32") {
    assert.equal(statSync(runtimeFile(panel.ctx)).mode & 0o077, 0);
  }
});

test("the index page carries the token and the language setting; assets do not", async () => {
  const index = await send(`${panel.url}/`);
  assert.equal(index.status, 200);
  assert.match(index.headers["content-type"], /^text\/html/);
  assert.match(index.text, new RegExp(`name="aam-token" content="${panel.token}"`));
  assert.match(index.text, /name="aam-language" content="auto"/);
  assert.equal(index.headers["cache-control"], "no-store");
  for (const path of ["/app.js", "/styles.css", "/i18n/en.json", "/pages/stats.js"]) {
    const asset = await send(`${panel.url}${path}`);
    assert.equal(asset.status, 200, path);
    assert.ok(!asset.text.includes(panel.token), path);
  }
});

test("static files have correct content types and no CORS headers", async () => {
  const types = {
    "/app.js": /^text\/javascript/,
    "/styles.css": /^text\/css/,
    "/i18n/uk.json": /^application\/json/,
    "/vendor/chart.umd.js": /^text\/javascript/,
    "/favicon.svg": /^image\/svg\+xml/,
    "/favicon.ico": /^image\/x-icon/,
  };
  for (const [path, pattern] of Object.entries(types)) {
    const response = await send(`${panel.url}${path}`);
    assert.equal(response.status, 200, path);
    assert.match(response.headers["content-type"], pattern, path);
    assert.equal(response.headers["x-content-type-options"], "nosniff");
    assert.equal(response.headers["access-control-allow-origin"], undefined);
  }
  const api = await get(panel, "/health");
  assert.equal(api.headers["cache-control"], "no-store");
  assert.equal(api.headers["access-control-allow-origin"], undefined);
  assert.match(api.headers["content-security-policy"], /default-src 'self'/);
});

test("the favicons are served without a token, cacheable by revalidation, under the CSP", async () => {
  for (const path of ["/favicon.svg", "/favicon.ico"]) {
    const response = await send(`${panel.url}${path}`);
    assert.equal(response.status, 200, path);
    assert.equal(response.headers["cache-control"], "no-cache", path);
    assert.match(response.headers["content-security-policy"], /img-src 'self' data:/);
    assert.ok(Number(response.headers["content-length"]) > 100, path);
  }
  const head = await send(`${panel.url}/favicon.ico`, { method: "HEAD" });
  assert.equal(head.status, 200);
  assert.equal((await send(`${panel.url}/favicon.png`)).status, 404);
});

test("the page makes no request outside the panel", async () => {
  const files = ["/", "/app.js", "/styles.css", "/dom.js", "/api.js", "/i18n.js"];
  for (const name of ["dashboard", "agents", "profiles", "stats", "sessions", "settings"]) {
    files.push(`/pages/${name}.js`);
  }
  for (const path of files) {
    const text = (await send(`${panel.url}${path}`)).text;
    assert.ok(
      !/https?:\/\/(?!127\.0\.0\.1|localhost)/.test(
        text.replace(/http:\/\/www\.w3\.org\/\S+/g, ""),
      ),
      path,
    );
  }
});

test("path traversal never leaves the public folder", async () => {
  const attempts = [
    "/../package.json",
    "/..%2f..%2f..%2fpackage.json",
    "/%2e%2e/%2e%2e/%2e%2e/package.json",
    "/vendor/../../lib/web/api.mjs",
    "/..%5c..%5cpackage.json",
    "/%00",
    "/pages/../../../../package.json",
    "//etc/passwd",
    "/i18n/en.json%00.png",
  ];
  for (const path of attempts) {
    const response = await rawPath(panel.url, path);
    assert.ok([400, 404].includes(response.status), `${path} -> ${response.status}`);
    assert.ok(!response.text.includes("ai-agent-manager"), path);
  }
  assert.equal((await rawPath(panel.url, "/vendor/THIRD-PARTY.md")).status, 404);
  assert.equal((await rawPath(panel.url, "/pages")).status, 404);
});

test("a symlink inside the public folder cannot reach a file outside", async (t) => {
  const base = mkdtempSync(join(tmpdir(), "ai-agent-web-"));
  const publicDir = join(base, "public");
  mkdirSync(publicDir);
  writeFileSync(join(publicDir, "index.html"), "<p>__AAM_TOKEN__ __AAM_LANGUAGE__</p>");
  writeFileSync(join(base, "secret.json"), '{"secret":true}');
  try {
    symlinkSync(join(base, "secret.json"), join(publicDir, "leak.json"), "file");
  } catch {
    rmSync(base, { recursive: true, force: true });
    t.skip("symbolic links are not allowed here");
    return;
  }
  const isolated = createPanel(panel.ctx, { port: 0, publicDir, deps: panelDeps() });
  try {
    const { url } = await isolated.start();
    const response = await send(`${url}/leak.json`);
    assert.equal(response.status, 404);
    assert.ok(!response.text.includes("secret"));
    assert.equal((await send(`${url}/`)).status, 200);
  } finally {
    await isolated.close();
    rmSync(base, { recursive: true, force: true });
  }
});

test("a folder link inside the public folder cannot reach files outside", async (t) => {
  const base = mkdtempSync(join(tmpdir(), "ai-agent-web-"));
  const publicDir = join(base, "public");
  const outside = join(base, "outside");
  mkdirSync(publicDir);
  mkdirSync(outside);
  writeFileSync(join(publicDir, "index.html"), "<p>__AAM_TOKEN__ __AAM_LANGUAGE__</p>");
  writeFileSync(join(outside, "data.json"), '{"secret":true}');
  try {
    symlinkSync(outside, join(publicDir, "linked"), "junction");
  } catch {
    rmSync(base, { recursive: true, force: true });
    t.skip("folder links are not allowed here");
    return;
  }
  const isolated = createPanel(panel.ctx, { port: 0, publicDir, deps: panelDeps() });
  try {
    const { url } = await isolated.start();
    const response = await send(`${url}/linked/data.json`);
    assert.equal(response.status, 404);
    assert.ok(!response.text.includes("secret"));
  } finally {
    await isolated.close();
    rmSync(base, { recursive: true, force: true });
  }
});

test("a request with a foreign Host header is rejected", async () => {
  const { port } = panel.info;
  for (const host of [
    `evil.example:${port}`,
    `localhost:${port}`,
    "127.0.0.1",
    `127.0.0.1:${port + 1}`,
  ]) {
    const response = await send(`${panel.url}/api/health`, { host });
    assert.equal(response.status, 403, host);
  }
  const good = await send(`${panel.url}/api/health`, { host: `127.0.0.1:${port}` });
  assert.equal(good.status, 200);
});

test("a request with a foreign Origin is rejected, a matching one is accepted", async () => {
  const bad = await send(`${panel.url}/api/health`, { headers: { Origin: "http://evil.example" } });
  assert.equal(bad.status, 403);
  const good = await send(`${panel.url}/api/health`, { headers: { Origin: panel.url } });
  assert.equal(good.status, 200);
  const badPost = await post(
    panel,
    "/settings/reset",
    { key: "maxAgents" },
    { Origin: "http://evil.example" },
  );
  assert.equal(badPost.status, 403);
});

test("every POST needs the token", async () => {
  const body = { key: "maxAgents" };
  const none = await send(`${panel.url}/api/settings/reset`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
  });
  assert.equal(none.status, 403);
  const wrong = await post(panel, "/settings/reset", body, {
    "X-AAM-Token": "x".repeat(panel.token.length),
  });
  assert.equal(wrong.status, 403);
  const short = await post(panel, "/settings/reset", body, { "X-AAM-Token": "x" });
  assert.equal(short.status, 403);
  const ok = await post(panel, "/settings/reset", body);
  assert.equal(ok.status, 200);
});

test("a POST needs a JSON content type and a JSON object", async () => {
  const noType = await send(`${panel.url}/api/settings/reset`, {
    method: "POST",
    headers: { "X-AAM-Token": panel.token },
    body: "{}",
  });
  assert.equal(noType.status, 415);
  const text = await send(`${panel.url}/api/settings/reset`, {
    method: "POST",
    headers: { "X-AAM-Token": panel.token, "Content-Type": "text/plain" },
    body: "{}",
  });
  assert.equal(text.status, 415);
  const broken = await post(panel, "/settings/reset", "{not json");
  assert.equal(broken.status, 400);
  const list = await post(panel, "/settings/reset", "[1]");
  assert.equal(list.status, 400);
  const charset = await send(`${panel.url}/api/settings/reset`, {
    method: "POST",
    headers: { "X-AAM-Token": panel.token, "Content-Type": "application/json; charset=utf-8" },
    body: { key: "maxAgents" },
  });
  assert.equal(charset.status, 200);
});

test("the body limit is 64 KiB", async () => {
  assert.equal(BODY_LIMIT, 64 * 1024);
  const big = JSON.stringify({ key: "maxAgents", padding: "x".repeat(BODY_LIMIT) });
  const declared = await post(panel, "/settings/reset", big);
  assert.equal(declared.status, 413);
  const small = JSON.stringify({ key: "maxAgents", padding: "x".repeat(BODY_LIMIT - 200) });
  assert.ok(Buffer.byteLength(small) < BODY_LIMIT);
  assert.equal((await post(panel, "/settings/reset", small)).status, 200);
});

test("unknown routes, methods and API paths are refused", async () => {
  assert.equal((await get(panel, "/nothing")).status, 404);
  assert.equal((await get(panel, "/shutdown")).status, 405);
  assert.equal((await post(panel, "/overview", {})).status, 405);
  const options = await send(`${panel.url}/api/health`, { method: "OPTIONS" });
  assert.equal(options.status, 405);
  assert.equal(options.headers["access-control-allow-origin"], undefined);
  assert.equal((await send(`${panel.url}/index.html`, { method: "POST", body: "{}" })).status, 404);
});

test("no endpoint takes a path, a command or a URL", async () => {
  const stats = await get(panel, `/stats?by=model&since=${encodeURIComponent("../../etc")}`);
  assert.equal(stats.status, 400);
  const format = await get(panel, `/stats/export?format=${encodeURIComponent("../x")}`);
  assert.equal(format.status, 400);
  const key = await post(panel, "/settings/set", { key: "../../x", value: 1 });
  assert.equal(key.status, 400);
});

test("the panel refuses to listen on a non-loopback address", async () => {
  for (const host of ["0.0.0.0", "192.168.1.20", "example.invalid", "::"]) {
    const ctx = repo.ctx({ AI_WEB_ENABLED: "1", AI_WEB_PORT: "0", AI_WEB_HOST: host });
    await assert.rejects(
      runPanel(ctx, { deps: panelDeps() }),
      (error) => error.code === "EHOST",
      host,
    );
  }
});

test("shutdown stops the panel, closes the port and removes the runtime file", async () => {
  const own = makeRepo();
  const running = await openPanel(own);
  try {
    const refused = await send(`${running.url}/api/shutdown`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: {},
    });
    assert.equal(refused.status, 403);
    assert.equal(await portAnswers("127.0.0.1", running.info.port), true);
    const accepted = await post(running, "/shutdown");
    assert.equal(accepted.status, 200);
    await running.panel.closed;
    assert.equal(await portAnswers("127.0.0.1", running.info.port), false);
    assert.equal(readRuntime(running.ctx), null);
  } finally {
    await running.close();
    own.cleanup();
  }
});

function chunkedPost(url, token, chunks, size) {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const req = httpRequest(
      {
        host: target.hostname,
        port: target.port,
        path: "/api/settings/reset",
        method: "POST",
        agent: false,
        headers: {
          "Content-Type": "application/json",
          "X-AAM-Token": token,
          "Transfer-Encoding": "chunked",
        },
      },
      (res) => {
        res.resume();
        res.on("end", () => resolve({ status: res.statusCode, headers: res.headers }));
      },
    );
    req.on("error", reject);
    req.write('{"key":"maxAgents","padding":"');
    for (let index = 0; index < chunks; index += 1) req.write("x".repeat(size));
    req.end('"}');
  });
}

test("a streamed body without Content-Length is limited to 64 KiB as well", async () => {
  const over = await chunkedPost(panel.url, panel.token, 8, 16 * 1024).catch((error) => ({
    status: error.code === "ECONNRESET" || error.code === "EPIPE" ? 413 : error.code,
  }));
  assert.equal(over.status, 413);
  const under = await chunkedPost(panel.url, panel.token, 2, 1024);
  assert.equal(under.status, 200);
});

test("the server sets explicit timeouts and a connection limit", () => {
  assert.deepEqual(LIMITS, {
    requestTimeout: 30_000,
    headersTimeout: 15_000,
    keepAliveTimeout: 5_000,
    maxConnections: 64,
  });
  const { server } = createPanel(panel.ctx, { port: 0, deps: panelDeps() });
  assert.equal(server.requestTimeout, 30_000);
  assert.equal(server.headersTimeout, 15_000);
  assert.equal(server.keepAliveTimeout, 5_000);
  assert.equal(server.maxConnections, 64);
});

test("a request URL with a backslash is rejected", async () => {
  for (const path of ["/api\\health", "/api/health?x=a\\b", "/\\app.js", "/pages\\..\\app.js"]) {
    const response = await rawPath(panel.url, path);
    assert.equal(response.status, 400, path);
  }
});

test("the Host header is compared without case but still needs the bound loopback host and port", async () => {
  const own = makeRepo();
  const running = await openPanel(own, { env: { AI_WEB_HOST: "localhost" } });
  try {
    const { port } = running.info;
    assert.match(running.url, /^http:\/\/localhost:/);
    for (const host of [`localhost:${port}`, `LocalHost:${port}`, `LOCALHOST:${port}`]) {
      assert.equal((await send(`${running.url}/api/health`, { host })).status, 200, host);
    }
    for (const host of [
      `localhost:${port + 1}`,
      `127.0.0.1:${port}`,
      "localhost",
      `evil.example:${port}`,
    ]) {
      assert.equal((await send(`${running.url}/api/health`, { host })).status, 403, host);
    }
  } finally {
    await running.close();
    own.cleanup();
  }
});

test("the language placeholder accepts auto, en and uk only and is never expanded as a pattern", async () => {
  const own = makeRepo();
  const running = await openPanel(own);
  const languageOf = async () =>
    /name="aam-language" content="([^"]*)"/.exec((await send(`${running.url}/`)).text)[1];
  const write = (language) =>
    writeFileSync(join(own.root, ".opencode", "local.json"), JSON.stringify({ language }));
  try {
    assert.equal(await languageOf(), "auto");
    for (const [value, expected] of [
      ["uk", "uk"],
      ["en", "en"],
      ["x$&y", "auto"],
      ["$'", "auto"],
      ['"><script>alert(1)</script>', "auto"],
      ["fr", "auto"],
    ]) {
      write(value);
      const page = await send(`${running.url}/`);
      assert.equal(await languageOf(), expected, value);
      assert.ok(!page.text.includes("__AAM_LANGUAGE__"), value);
      assert.ok(!page.text.includes("<script>alert"), value);
    }
  } finally {
    await running.close();
    own.cleanup();
  }
});

test("a failure after the port is open closes the panel and rethrows", async () => {
  const own = makeRepo();
  const wanted = await freePort();
  const ctx = own.ctx({
    AI_WEB_ENABLED: "1",
    AI_WEB_PORT: String(wanted),
    AI_WEB_AUTO_PORT: "0",
  });
  try {
    await assert.rejects(
      runPanel(ctx, {
        deps: panelDeps(),
        writeRuntime: () => {
          throw new Error("disk full");
        },
      }),
      /disk full/,
    );
    assert.equal(await portAnswers("127.0.0.1", wanted), false);
    assert.equal(readRuntime(ctx), null);
  } finally {
    own.cleanup();
  }
});

test("a second panel never overwrites the runtime file of a live one", async () => {
  const own = makeRepo();
  const first = await openPanel(own);
  try {
    const before = readRuntime(first.ctx);
    await assert.rejects(
      runPanel(first.ctx, { deps: panelDeps() }),
      (error) => error.code === "EOWNED" && error.url === first.url,
    );
    assert.deepEqual(readRuntime(first.ctx), before);
    assert.equal((await fetchHealth(first.url))?.instance, first.info.instance);
  } finally {
    await first.close();
    own.cleanup();
  }
});

test("a panel replaces the runtime file of a dead one", async () => {
  const own = makeRepo();
  const first = await openPanel(own);
  const stale = readRuntime(first.ctx);
  await first.close();
  writeFileSync(runtimeFile(first.ctx), JSON.stringify(stale));
  const second = await openPanel(own);
  try {
    assert.equal(readRuntime(second.ctx).instance, second.info.instance);
    assert.notEqual(second.info.instance, stale.instance);
  } finally {
    await second.close();
    own.cleanup();
  }
});

test("the runtime file is trusted only when host, port and url agree on a loopback address", async () => {
  const own = makeRepo();
  const ctx = own.ctx();
  mkdirSync(ctx.paths.runtime, { recursive: true });
  const good = {
    instance: "i",
    pid: process.pid,
    host: "127.0.0.1",
    port: 8123,
    url: "http://127.0.0.1:8123",
    root: own.root,
    version: "0.0.0",
    startedAt: 1,
    token: "t",
  };
  const write = (patch) => writeFileSync(runtimeFile(ctx), JSON.stringify({ ...good, ...patch }));
  try {
    write({});
    assert.equal(readRuntime(ctx).port, 8123);
    write({ host: "localhost", url: "http://localhost:8123" });
    assert.equal(readRuntime(ctx).host, "localhost");
    write({ host: "::1", url: "http://[::1]:8123" });
    assert.equal(readRuntime(ctx).host, "::1");
    const tampered = [
      { host: "192.168.0.9" },
      { host: "example.invalid", url: "http://example.invalid:8123" },
      { host: "0.0.0.0", url: "http://0.0.0.0:8123" },
      { url: "http://127.0.0.1:9999" },
      { url: "http://evil.example:8123" },
      { url: "http://127.0.0.1:8123/path" },
      { url: "http://user:pw@127.0.0.1:8123" },
      { url: "https://127.0.0.1:8123" },
      { port: "8123" },
      { port: 0, url: "http://127.0.0.1:0" },
      { port: 70000, url: "http://127.0.0.1:70000" },
      { pid: 0 },
    ];
    for (const patch of tampered) {
      write(patch);
      assert.equal(readRuntime(ctx), null, JSON.stringify(patch));
    }
  } finally {
    own.cleanup();
  }
});

test("no request goes to a non-loopback address", async () => {
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = (...args) => {
    calls.push(String(args[0]));
    return original(...args);
  };
  try {
    for (const url of [
      "http://203.0.113.5:80",
      "http://example.invalid:80",
      "http://user:pw@127.0.0.1:80",
      "http://127.0.0.1:80/x",
      "ftp://127.0.0.1:80",
      "not a url",
    ]) {
      assert.equal(isPanelUrl(url), false, url);
      assert.equal(await fetchHealth(url), null, url);
      assert.equal(await requestShutdown({ url, token: "secret-token" }), false, url);
    }
    assert.deepEqual(calls, []);
    assert.equal(isPanelUrl("http://127.0.0.1:8095"), true);
    assert.equal(isPanelUrl("http://[::1]:8095"), true);
    assert.equal(isPanelUrl("http://localhost:8095"), true);
  } finally {
    globalThis.fetch = original;
  }
});

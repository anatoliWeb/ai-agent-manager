import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { runCli } from "../../scripts/ai/lib/cli/index.mjs";
import { crashHandler, webCommand } from "../../scripts/ai/lib/cli/web.mjs";
import { createServer } from "node:http";
import { resolveSettings } from "../../scripts/ai/lib/context.mjs";
import { portAnswers } from "../../scripts/ai/lib/web/ports.mjs";
import { readRuntime, runtimeFile } from "../../scripts/ai/lib/web/runtime.mjs";
import { makeRepo } from "./helpers.mjs";
import { deadPid, freePort, occupyPort, panelDeps, send } from "./web-helpers.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const servers = [];
const repos = [];

after(() => {
  for (const repo of repos) repo.cleanup();
});

function newRepo() {
  const repo = makeRepo();
  repos.push(repo);
  return repo;
}

function inProcessServer(deps = panelDeps()) {
  return (ctx) => {
    const state = { code: null };
    const done = webCommand(
      ctx,
      { positionals: ["serve"], flags: {} },
      { web: { standalone: false, panelOptions: { deps } } },
    ).then((result) => {
      state.code = result.code;
    });
    servers.push(done);
    return { pid: process.pid, exitCode: () => state.code };
  };
}

function cli(repo, env, web = {}) {
  const baseEnv = { AI_WEB_ENABLED: "1", ...env };
  return async (...argv) => {
    const out = [];
    const err = [];
    const code = await runCli(["--root", repo.root, ...argv], {
      io: { out: (line) => out.push(line), err: (line) => err.push(line) },
      env: baseEnv,
      deps: {
        web: {
          spawnServer: inProcessServer(),
          healthTimeoutMs: 800,
          startTimeoutMs: 8000,
          silentWaitMs: 300,
          pollMs: 25,
          ...web,
        },
      },
    });
    const text = [...out, ...err].join("\n");
    return { code, out, err, text, json: () => JSON.parse(out.join("\n")) };
  };
}

async function stopAll(...runners) {
  for (const run of runners) await run("web", "stop");
  await Promise.all(servers.splice(0));
}

test("start and open refuse when the panel is off and explain both ways to turn it on", async () => {
  const repo = newRepo();
  const run = cli(repo, { AI_WEB_ENABLED: "" });
  const start = await run("web", "start");
  assert.equal(start.code, 2);
  assert.match(start.text, /ai-agent config set web\.enabled true/);
  assert.match(start.text, /AI_WEB_ENABLED=1/);
  assert.equal((await run("web", "open", "--no-open")).code, 2);
  assert.equal(existsSync(runtimeFile(repo.ctx())), false);
  const status = await run("web", "status");
  assert.equal(status.code, 0);
  assert.match(status.text, /stopped/);
});

test("a value locked off by the environment says so", async () => {
  const repo = newRepo();
  const run = cli(repo, { AI_WEB_ENABLED: "0" });
  const start = await run("web", "start");
  assert.equal(start.code, 2);
  assert.match(start.text, /locked by env AI_WEB_ENABLED=0/);
});

test("a non-loopback web.host is refused with exit 2", async () => {
  const repo = newRepo();
  for (const host of ["0.0.0.0", "192.168.0.5", "example.invalid"]) {
    const run = cli(repo, { AI_WEB_HOST: host });
    const start = await run("web", "start");
    assert.equal(start.code, 2, host);
    assert.match(start.text, /not a loopback address/);
    assert.equal(existsSync(runtimeFile(repo.ctx())), false);
  }
});

test("an unknown action is a usage error", async () => {
  const repo = newRepo();
  const run = cli(repo, {});
  const result = await run("web", "restart");
  assert.equal(result.code, 2);
  assert.match(result.text, /unknown web action/);
});

test("start, status, second start (reuse), safe stop", async () => {
  const repo = newRepo();
  const run = cli(repo, { AI_WEB_PORT: "0" });
  try {
    const first = await run("web", "start", "--json");
    assert.equal(first.code, 0, first.text);
    const started = first.json();
    assert.equal(started.reused, false);
    assert.match(started.url, /^http:\/\/127\.0\.0\.1:\d+$/);
    assert.equal(JSON.stringify(started).includes(readRuntime(repo.ctx()).token), false);

    const health = (await send(`${started.url}/api/health`)).json();
    assert.equal(health.instance, started.instance);

    const status = await run("web", "status");
    assert.equal(status.code, 0);
    assert.match(status.text, /web panel: running/);
    assert.match(status.text, new RegExp(started.url.replace(/\./g, "\\.")));
    assert.match(status.text, /process: \d+/);
    assert.match(status.text, /uptime: \d+s/);

    const second = await run("web", "start", "--json");
    assert.equal(second.code, 0);
    assert.equal(second.json().reused, true);
    assert.equal(second.json().url, started.url);
    assert.equal(second.json().instance, started.instance);
    assert.match((await run("web", "start")).text, /already running at/);

    const stop = await run("web", "stop");
    assert.equal(stop.code, 0, stop.text);
    assert.match(stop.text, /web panel stopped/);
    assert.equal(await portAnswers("127.0.0.1", started.port), false);
    assert.equal(existsSync(runtimeFile(repo.ctx())), false);
    assert.match((await run("web", "status")).text, /web panel: stopped/);
    assert.match((await run("web", "stop")).text, /not running/);
  } finally {
    await stopAll(run);
  }
});

test("a busy configured port moves to another one and the setting stays", async () => {
  const repo = newRepo();
  const holder = await occupyPort();
  const run = cli(repo, { AI_WEB_PORT: String(holder.port) });
  try {
    const start = await run("web", "start", "--json");
    assert.equal(start.code, 0, start.text);
    const data = start.json();
    assert.notEqual(data.port, holder.port);
    assert.equal(data.configuredPort, holder.port);
    assert.equal(data.portDiffers, true);
    assert.equal(
      resolveSettings(repo.ctx({ AI_WEB_PORT: String(holder.port) })).settings.web.port,
      holder.port,
    );
    assert.equal(existsSync(repo.ctx().paths.local), false);

    const text = (await run("web", "start")).text;
    assert.match(text, /already running/);
    const status = await run("web", "status");
    assert.match(status.text, new RegExp(`port: ${data.port} \\(configured: ${holder.port}\\)`));
    assert.equal(await portAnswers("127.0.0.1", holder.port), true);
  } finally {
    await stopAll(run);
    await holder.close();
  }
});

test("the shift of the port is printed when a new panel starts", async () => {
  const repo = newRepo();
  const holder = await occupyPort();
  const run = cli(repo, { AI_WEB_PORT: String(holder.port) });
  try {
    const start = await run("web", "start");
    assert.match(start.text, new RegExp(`port ${holder.port} is not available; using port \\d+`));
  } finally {
    await stopAll(run);
    await holder.close();
  }
});

test("autoPort off fails with a clear message and leaves the foreign listener alone", async () => {
  const repo = newRepo();
  const holder = await occupyPort();
  const run = cli(repo, { AI_WEB_PORT: String(holder.port), AI_WEB_AUTO_PORT: "0" });
  try {
    const start = await run("web", "start");
    assert.equal(start.code, 1);
    assert.match(start.text, new RegExp(`port ${holder.port} is in use and web\\.autoPort is off`));
    assert.equal(existsSync(runtimeFile(repo.ctx())), false);
    assert.equal(existsSync(join(repo.ctx().paths.runtime, "web-error.json")), false);
    assert.equal(await portAnswers("127.0.0.1", holder.port), true);
  } finally {
    await stopAll(run);
    await holder.close();
  }
});

test("two projects run side by side with their own port and instance", async () => {
  const first = newRepo();
  const second = newRepo();
  const wanted = String(await freePort());
  const runFirst = cli(first, { AI_WEB_PORT: wanted });
  const runSecond = cli(second, { AI_WEB_PORT: wanted });
  try {
    const a = (await runFirst("web", "start", "--json")).json();
    const b = (await runSecond("web", "start", "--json")).json();
    assert.equal(a.port, Number(wanted));
    assert.notEqual(b.port, a.port);
    assert.notEqual(b.instance, a.instance);
    assert.equal((await send(`${a.url}/api/health`)).json().instance, a.instance);
    assert.equal((await send(`${b.url}/api/health`)).json().instance, b.instance);
    assert.equal(readRuntime(first.ctx()).root, first.root);
    assert.equal(readRuntime(second.ctx()).root, second.root);
    assert.equal((await runFirst("web", "stop")).code, 0);
    assert.equal(await portAnswers("127.0.0.1", a.port), false);
    assert.equal((await send(`${b.url}/api/health`)).status, 200);
    assert.match((await runSecond("web", "status")).text, /running/);
  } finally {
    await stopAll(runFirst, runSecond);
  }
});

function writeRuntimeFile(repo, text) {
  mkdirSync(repo.ctx().paths.runtime, { recursive: true });
  writeFileSync(runtimeFile(repo.ctx()), text);
}

function staleFile(repo, patch = {}) {
  const info = {
    instance: "stale-instance",
    pid: deadPid(),
    host: "127.0.0.1",
    port: 9,
    url: "http://127.0.0.1:9",
    root: repo.root,
    version: "0.0.0",
    startedAt: 1,
    token: "stale-token",
    ...patch,
  };
  writeRuntimeFile(repo, JSON.stringify(info));
  return info;
}

test("a stale runtime file of a dead process is removed by status, stop and start", async () => {
  const repo = newRepo();
  const run = cli(repo, { AI_WEB_PORT: "0" });
  try {
    staleFile(repo);
    const status = await run("web", "status");
    assert.match(status.text, /stopped/);
    assert.match(status.text, /stale runtime file/);
    assert.equal(existsSync(runtimeFile(repo.ctx())), false);

    staleFile(repo);
    const stop = await run("web", "stop");
    assert.equal(stop.code, 0);
    assert.equal(existsSync(runtimeFile(repo.ctx())), false);

    staleFile(repo);
    const start = await run("web", "start", "--json");
    assert.equal(start.code, 0, start.text);
    assert.notEqual(start.json().instance, "stale-instance");
    assert.equal(readRuntime(repo.ctx()).instance, start.json().instance);
  } finally {
    await stopAll(run);
  }
});

test("a corrupt runtime file is treated as stale", async () => {
  const repo = newRepo();
  const run = cli(repo, {});
  writeRuntimeFile(repo, "{not json");
  assert.match((await run("web", "status")).text, /stopped/);
  assert.equal(existsSync(runtimeFile(repo.ctx())), false);
});

test("stop never touches a foreign listener on the recorded port", async () => {
  const repo = newRepo();
  const holder = await occupyPort();
  const run = cli(repo, {});
  try {
    staleFile(repo, { port: holder.port, url: `http://127.0.0.1:${holder.port}` });
    const stop = await run("web", "stop");
    assert.equal(stop.code, 0, stop.text);
    assert.equal(existsSync(runtimeFile(repo.ctx())), false);
    assert.equal(await portAnswers("127.0.0.1", holder.port), true);
  } finally {
    await holder.close();
  }
});

test("an address that answers with another instance is stale, and that panel keeps running", async () => {
  const repo = newRepo();
  const other = newRepo();
  const runOther = cli(other, { AI_WEB_PORT: "0" });
  const run = cli(repo, {});
  try {
    const started = (await runOther("web", "start", "--json")).json();
    staleFile(repo, { port: started.port, url: started.url, pid: process.pid });
    const stop = await run("web", "stop");
    assert.equal(stop.code, 0, stop.text);
    assert.match(stop.text, /stale runtime file/);
    assert.equal(existsSync(runtimeFile(repo.ctx())), false);
    assert.equal((await send(`${started.url}/api/health`)).status, 200);
    assert.equal(readRuntime(other.ctx()).instance, started.instance);
  } finally {
    await stopAll(runOther);
  }
});

test("a live process that does not answer is left alone", async () => {
  const repo = newRepo();
  const holder = await occupyPort();
  const run = cli(repo, {});
  try {
    staleFile(repo, {
      port: holder.port,
      url: `http://127.0.0.1:${holder.port}`,
      pid: process.pid,
    });
    const stop = await run("web", "stop");
    assert.equal(stop.code, 1);
    assert.match(stop.text, /does not answer; it was not touched/);
    assert.equal(existsSync(runtimeFile(repo.ctx())), true);
    assert.match((await run("web", "status")).text, /does not answer/);
    assert.equal(await portAnswers("127.0.0.1", holder.port), true);
  } finally {
    await holder.close();
  }
});

test("open starts the panel and opens the browser; --no-open only prints the address", async () => {
  const repo = newRepo();
  const opened = [];
  const run = cli(
    repo,
    { AI_WEB_PORT: "0" },
    {
      openBrowser: async (url) => {
        opened.push(url);
        return { ok: true };
      },
    },
  );
  try {
    const quiet = await run("web", "open", "--no-open", "--json");
    assert.equal(quiet.code, 0, quiet.text);
    assert.deepEqual(opened, []);
    const data = quiet.json();
    assert.equal(data.opened, false);
    const loud = await run("web", "open");
    assert.equal(loud.code, 0);
    assert.deepEqual(opened, [data.url]);
    assert.match(loud.text, /opened http:\/\/127\.0\.0\.1:\d+ in the default browser/);
  } finally {
    await stopAll(run);
  }
});

test("a browser that cannot be opened is reported with the address", async () => {
  const repo = newRepo();
  const run = cli(
    repo,
    { AI_WEB_PORT: "0" },
    {
      openBrowser: async () => ({ ok: false, error: "no browser" }),
    },
  );
  try {
    const result = await run("web", "open");
    assert.equal(result.code, 0);
    assert.match(
      result.text,
      /could not open the browser \(no browser\); open http:\/\/127\.0\.0\.1:\d+ yourself/,
    );
  } finally {
    await stopAll(run);
  }
});

test("the runtime file is ignored by Git", () => {
  let status;
  try {
    execFileSync("git", ["check-ignore", "-q", "--", ".opencode/runtime/web.json"], {
      cwd: ROOT,
      stdio: "ignore",
    });
    status = 0;
  } catch (error) {
    status = error.code === "ENOENT" ? null : error.status;
  }
  if (status === null) return;
  assert.equal(status, 0);
  assert.match(readFileSync(join(ROOT, ".gitignore"), "utf8"), /^\.opencode\/runtime\/$/m);
});

test("a real detached panel survives the command and stops on request", async () => {
  const repo = newRepo();
  const env = { ...process.env, AI_WEB_ENABLED: "1", AI_WEB_PORT: "0" };
  const out = [];
  const err = [];
  const run = (...argv) =>
    runCli(["--root", repo.root, ...argv], {
      io: { out: (line) => out.push(line), err: (line) => err.push(line) },
      env,
      deps: { web: { healthTimeoutMs: 1000 } },
    });
  let pid = null;
  try {
    assert.equal(await run("web", "start", "--json"), 0, err.join("\n"));
    const started = JSON.parse(out.join("\n"));
    pid = started.pid;
    assert.notEqual(pid, process.pid);
    const page = await send(`${started.url}/`);
    assert.equal(page.status, 200);
    assert.match(page.text, /AI Agent Manager/);
    assert.equal((await send(`${started.url}/api/health`)).json().instance, started.instance);
    process.kill(pid, 0);

    out.length = 0;
    assert.equal(await run("web", "stop"), 0, err.join("\n"));
    assert.match(out.join("\n"), /web panel stopped/);
    assert.equal(await portAnswers("127.0.0.1", started.port), false);
    assert.equal(existsSync(runtimeFile(repo.ctx())), false);
    const deadline = Date.now() + 5000;
    for (;;) {
      try {
        process.kill(pid, 0);
      } catch {
        break;
      }
      assert.ok(Date.now() < deadline, "the panel process is still running");
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    pid = null;
  } finally {
    if (pid) {
      await run("web", "stop");
      try {
        process.kill(pid);
      } catch {
        // already gone
      }
    }
  }
});

test("two simultaneous starts give one panel, one runtime file and one port", async () => {
  const repo = newRepo();
  let spawned = 0;
  const run = cli(
    repo,
    { AI_WEB_PORT: "0" },
    {
      spawnServer: (ctx) => {
        spawned += 1;
        return inProcessServer()(ctx);
      },
    },
  );
  try {
    const results = await Promise.all([
      run("web", "start", "--json"),
      run("web", "start", "--json"),
      run("web", "start", "--json"),
    ]);
    assert.deepEqual(
      results.map((result) => result.code),
      [0, 0, 0],
      results.map((result) => result.text).join("\n"),
    );
    const data = results.map((result) => result.json());
    assert.equal(spawned, 1);
    assert.equal(new Set(data.map((item) => item.instance)).size, 1);
    assert.equal(new Set(data.map((item) => item.port)).size, 1);
    assert.equal(data.filter((item) => item.reused === false).length, 1);
    assert.equal(readRuntime(repo.ctx()).instance, data[0].instance);
    assert.equal((await send(`${data[0].url}/api/health`)).json().instance, data[0].instance);
  } finally {
    await stopAll(run);
  }
});

test("a tampered runtime file never gets a request, a token or a stop call", async () => {
  const repo = newRepo();
  const requests = [];
  const recorder = createServer((req, res) => {
    requests.push(`${req.method} ${req.url} ${req.headers["x-aam-token"] ?? ""}`);
    res.end("{}");
  });
  await new Promise((resolve) => recorder.listen(0, "127.0.0.1", resolve));
  const { port } = recorder.address();
  const original = globalThis.fetch;
  const outgoing = [];
  globalThis.fetch = (...args) => {
    outgoing.push(String(args[0]));
    return original(...args);
  };
  const run = cli(repo, { AI_WEB_PORT: "0" });
  try {
    for (const patch of [
      { host: "192.168.0.9", url: `http://127.0.0.1:${port}`, port },
      { host: "example.invalid", url: "http://example.invalid:8095", port: 8095 },
      { url: `http://127.0.0.1:${port}`, port: port + 1 },
    ]) {
      staleFile(repo, { pid: process.pid, token: "secret-token", ...patch });
      const stop = await run("web", "stop");
      assert.equal(stop.code, 0, stop.text);
      assert.match(stop.text, /stale runtime file/);
      staleFile(repo, { pid: process.pid, token: "secret-token", ...patch });
      assert.match((await run("web", "status")).text, /stopped/);
      assert.equal(existsSync(runtimeFile(repo.ctx())), false);
    }
    assert.deepEqual(requests, []);
    assert.deepEqual(outgoing, []);
  } finally {
    globalThis.fetch = original;
    await new Promise((resolve) => recorder.close(resolve));
    await stopAll(run);
  }
});

test("the crash handler logs one short line, closes the panel and exits with 1", async () => {
  const events = [];
  const handler = crashHandler({
    close: async () => events.push("close"),
    exit: (code) => events.push(`exit ${code}`),
    write: (line) => events.push(line),
  });
  handler(new Error("first line\nsecond line with detail"));
  handler(new Error("ignored second crash"));
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(events, ["web panel stopped: first line\n", "close", "exit 1"]);
});

test("serve fails with a non-zero code, writes the reason and leaves no listener when the runtime file cannot be written", async () => {
  const repo = newRepo();
  const wanted = await freePort();
  const exits = [];
  const result = await webCommand(
    repo.ctx({ AI_WEB_ENABLED: "1", AI_WEB_PORT: String(wanted), AI_WEB_AUTO_PORT: "0" }),
    { positionals: ["serve"], flags: {} },
    {
      web: {
        standalone: false,
        exit: (code) => exits.push(code),
        panelOptions: {
          deps: panelDeps(),
          writeRuntime: () => {
            throw new Error("disk full");
          },
        },
      },
    },
  );
  assert.equal(result.code, 1);
  assert.match(result.text ?? result.lines.join("\n"), /disk full/);
  assert.equal(await portAnswers("127.0.0.1", wanted), false);
  assert.equal(existsSync(runtimeFile(repo.ctx())), false);
});

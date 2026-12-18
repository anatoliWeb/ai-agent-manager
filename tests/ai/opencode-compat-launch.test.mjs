import { after, describe, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  buildInvocation,
  resolveLauncher,
  withForwardedSettings,
} from "../../scripts/ai/lib/opencode.mjs";
import { startServer } from "../../scripts/ai/lib/server.mjs";
import { interactiveRun } from "../../scripts/ai/lib/supervisor.mjs";
import { makeRepo } from "./helpers.mjs";

const repo = makeRepo();
after(() => repo.cleanup());

const recorder = join(repo.root, "record-launch.mjs");
writeFileSync(
  recorder,
  [
    'import { realpathSync, writeFileSync } from "node:fs";',
    "writeFileSync(",
    "  process.env.LAUNCH_OUT,",
    "  JSON.stringify({ args: process.argv.slice(2), cwd: realpathSync(process.cwd()) }),",
    ");",
  ].join("\n"),
);

const fakeServer = join(repo.root, "fake-serve.mjs");
writeFileSync(
  fakeServer,
  [
    'import { createServer } from "node:http";',
    'import { writeFileSync } from "node:fs";',
    "const args = process.argv.slice(2);",
    "const port = Number(args[args.indexOf('--port') + 1]);",
    "const host = args[args.indexOf('--hostname') + 1];",
    "writeFileSync(process.env.LAUNCH_OUT, JSON.stringify({",
    "  args,",
    "  password: process.env.OPENCODE_SERVER_PASSWORD,",
    "  supervised: process.env.AI_AGENT_SUPERVISED,",
    "  wslenv: process.env.WSLENV,",
    "}));",
    "createServer((request, response) => {",
    "  if (process.env.HEALTH === 'html') {",
    "    response.writeHead(200, { 'content-type': 'text/html' });",
    "    response.end('<!doctype html><html></html>');",
    "    return;",
    "  }",
    "  response.writeHead(200, { 'content-type': 'application/json' });",
    "  response.end(JSON.stringify({ healthy: true, version: 'fake' }));",
    "}).listen(port, host);",
  ].join("\n"),
);

const readOut = (file) => JSON.parse(readFileSync(file, "utf8"));

describe("how a lite run starts OpenCode", () => {
  test("a lite run passes --agent and the extra arguments to the launcher, in the project root", async () => {
    const out = join(repo.root, "lite-out.json");
    const ctx = repo.ctx({ AI_OPENCODE_BIN: recorder, LAUNCH_OUT: out });
    const code = await interactiveRun(ctx, {
      role: "orchestrator",
      args: ["-s", "ses_1"],
      io: { out: () => {}, err: () => {} },
    });
    assert.equal(code, 0);
    const seen = readOut(out);
    assert.deepEqual(seen.args, ["--agent", "orchestrator", "-s", "ses_1"]);
    assert.equal(seen.cwd, realpathSync(repo.root));
    assert.equal(existsSync(join(repo.root, ".opencode", "opencode.jsonc")), true);
  });

  test("on Windows with the WSL launcher the project root is given to wsl.exe with --cd", () => {
    const launcher = { ok: true, mode: "wsl", command: "wsl.exe", distro: "Debian" };
    const inv = buildInvocation(launcher, ["--agent", "orchestrator"], {
      cwd: "C:\\work\\project",
    });
    assert.equal(inv.command, "wsl.exe");
    assert.deepEqual(inv.args, [
      "-d",
      "Debian",
      "--cd",
      "C:\\work\\project",
      "-e",
      "opencode",
      "--agent",
      "orchestrator",
    ]);
  });

  test("a launcher batch file that calls wsl is found from its text", () => {
    const bat = join(repo.root, "opencode.bat");
    writeFileSync(bat, "@echo off\r\nwsl -d Debian opencode %*\r\n");
    const launcher = resolveLauncher({ openCode: { bin: bat } }, {}, "win32");
    assert.equal(launcher.mode, "wsl");
    assert.equal(launcher.distro, "Debian");
  });

  test("a native executable (for example the bundled 2.x binary) is started directly", () => {
    const exe = "C:\\apps\\opencode-cli.exe";
    const launcher = resolveLauncher({ openCode: { bin: exe } }, {}, "win32");
    assert.equal(launcher.mode, "native");
    const inv = buildInvocation(launcher, ["--agent", "orchestrator"], { cwd: "C:\\p" });
    assert.equal(inv.command, exe);
    assert.deepEqual(inv.args, ["--agent", "orchestrator"]);
  });

  test("manager variables are forwarded into WSL through WSLENV", () => {
    const env = withForwardedSettings({ AI_STATS: "0", WSLENV: "KEEP/p" });
    assert.match(env.WSLENV, /^KEEP\/p:/);
    assert.match(env.WSLENV, /AI_STATS/);
  });
});

describe("how a supervised run starts OpenCode", () => {
  const launcher = resolveLauncher({ openCode: { bin: fakeServer } }, {}, "linux");

  test("the server is started with serve, a free port, a loopback host and a private password", async () => {
    const out = join(repo.root, "serve-out.json");
    const server = await startServer(launcher, {
      cwd: repo.root,
      env: { ...process.env, LAUNCH_OUT: out, HEALTH: "json" },
      startupSeconds: 20,
    });
    try {
      const seen = readOut(out);
      assert.deepEqual(seen.args.slice(0, 1), ["serve"]);
      assert.equal(seen.args[seen.args.indexOf("--hostname") + 1], "127.0.0.1");
      assert.equal(Number(seen.args[seen.args.indexOf("--port") + 1]), server.port);
      assert.match(seen.password, /^[0-9a-f]{32}$/);
      assert.equal(seen.supervised, "1");
      assert.match(seen.wslenv, /OPENCODE_SERVER_PASSWORD/);
      assert.match(seen.wslenv, /AI_AGENT_SUPERVISED/);
    } finally {
      await server.stop();
    }
  });

  test("a server that answers the health route with a web page is refused", async () => {
    const out = join(repo.root, "serve-html-out.json");
    await assert.rejects(
      startServer(launcher, {
        cwd: repo.root,
        env: { ...process.env, LAUNCH_OUT: out, HEALTH: "html" },
        startupSeconds: 20,
      }),
      /answered \/global\/health with a page instead of JSON/,
    );
  });

  test("the server is never bound outside loopback without the explicit test switch", async () => {
    await assert.rejects(
      startServer(launcher, { cwd: repo.root, env: { ...process.env }, hostname: "0.0.0.0" }),
      /only loopback/,
    );
  });
});

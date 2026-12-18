import { test, after } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  buildInvocation,
  listModels,
  listProviders,
  resolveLauncher,
  runCapture,
  toWslPath,
  version,
} from "../../scripts/ai/lib/opencode.mjs";
import { makeRepo } from "./helpers.mjs";

const repo = makeRepo();
after(() => repo.cleanup());

const fakeOpenCode = join(repo.root, "fake-opencode.mjs");
writeFileSync(
  fakeOpenCode,
  [
    "const args = process.argv.slice(2);",
    'if (args[0] === "--version") console.log("1.18.3");',
    'else if (args[0] === "models") console.log("openai/gpt-6.1-terra\\nanthropic/claude-sonnet-5-5\\nnoise line");',
    'else if (args[0] === "providers") console.log("* OpenAI oauth\\n* Anthropic api\\nignored");',
    'else if (args[0] === "fail") { console.error("provider exploded"); process.exit(3); }',
    "else console.log(JSON.stringify(args));",
  ].join("\n"),
);

const nodeLauncher = resolveLauncher({ openCode: { bin: fakeOpenCode } }, {}, "linux");

const specialArgs = ["a b", "c&d", "$HOME", 'x"y', "%PATH%", "--flag=value", "", "a;b|c"];

test("a .mjs binary runs through node with the file as the first argument", () => {
  for (const platform of ["win32", "linux"]) {
    const launcher = resolveLauncher(
      { openCode: { bin: "C:\\tools\\opencode.mjs" } },
      {},
      platform,
    );
    assert.equal(launcher.ok, true);
    assert.equal(launcher.mode, "node");
    assert.equal(launcher.command, process.execPath);
    assert.deepEqual(launcher.prefix, ["C:\\tools\\opencode.mjs"]);
    assert.equal(launcher.shell, false);
  }
});

test("a .cjs or .js binary and AI_OPENCODE_BIN also select node mode", () => {
  assert.equal(resolveLauncher({ openCode: { bin: "/x/cli.cjs" } }, {}, "linux").mode, "node");
  assert.equal(resolveLauncher({ openCode: { bin: "/x/cli.js" } }, {}, "linux").mode, "node");
  const fromEnv = resolveLauncher({ openCode: {} }, { AI_OPENCODE_BIN: "/x/cli.mjs" }, "linux");
  assert.equal(fromEnv.mode, "node");
  assert.deepEqual(fromEnv.prefix, ["/x/cli.mjs"]);
});

test("win32 with a configured WSL distribution selects wsl mode", () => {
  const launcher = resolveLauncher({ openCode: { bin: "", wslDistro: "Debian" } }, {}, "win32");
  assert.equal(launcher.ok, true);
  assert.equal(launcher.mode, "wsl");
  assert.equal(launcher.command, "wsl.exe");
  assert.equal(launcher.distro, "Debian");
});

test("bin set to wsl selects wsl mode on win32", () => {
  const launcher = resolveLauncher({ openCode: { bin: "wsl", wslDistro: "Ubuntu" } }, {}, "win32");
  assert.equal(launcher.mode, "wsl");
  assert.equal(launcher.distro, "Ubuntu");
});

test("a batch file that starts opencode in WSL is detected", () => {
  const bat = join(repo.root, "opencode.bat");
  writeFileSync(bat, "@echo off\r\nwsl -d Debian opencode %*\r\n");
  const launcher = resolveLauncher({ openCode: { bin: bat } }, {}, "win32");
  assert.equal(launcher.mode, "wsl");
  assert.equal(launcher.command, "wsl.exe");
  assert.equal(launcher.distro, "Debian");
  assert.equal(launcher.source, bat);
});

test("a cmd file with wsl.exe, a long distribution flag and -e is detected", () => {
  const cmd = join(repo.root, "opencode.cmd");
  writeFileSync(cmd, "@echo off\r\nwsl.exe --distribution Ubuntu -e opencode %*\r\n");
  const launcher = resolveLauncher({ openCode: { bin: cmd } }, {}, "win32");
  assert.equal(launcher.mode, "wsl");
  assert.equal(launcher.distro, "Ubuntu");
});

test("a batch file without a distribution uses the configured one", () => {
  const bat = join(repo.root, "opencode-default.bat");
  writeFileSync(bat, "@echo off\r\nwsl opencode %*\r\n");
  const launcher = resolveLauncher({ openCode: { bin: bat, wslDistro: "Alpine" } }, {}, "win32");
  assert.equal(launcher.mode, "wsl");
  assert.equal(launcher.distro, "Alpine");
});

test("a batch file that is not a WSL wrapper runs through the shell", () => {
  const bat = join(repo.root, "plain.bat");
  writeFileSync(bat, "@echo off\r\nC:\\tools\\opencode.exe %*\r\n");
  const launcher = resolveLauncher({ openCode: { bin: bat } }, {}, "win32");
  assert.equal(launcher.mode, "shell");
  assert.equal(launcher.shell, true);
});

test("an .exe on win32 and any binary on linux run natively", () => {
  const exe = resolveLauncher({ openCode: { bin: "C:\\tools\\opencode.exe" } }, {}, "win32");
  assert.equal(exe.mode, "native");
  assert.equal(exe.shell, false);
  const posix = resolveLauncher({ openCode: { bin: "/usr/local/bin/opencode" } }, {}, "linux");
  assert.equal(posix.mode, "native");
  assert.equal(posix.command, "/usr/local/bin/opencode");
});

test("wsl invocation keeps every argument verbatim and avoids the shell", () => {
  const launcher = { mode: "wsl", command: "wsl.exe", distro: "Debian" };
  const cwd = "E:\\work\\repo";
  const invocation = buildInvocation(launcher, ["run", ...specialArgs], { cwd });
  assert.equal(invocation.command, "wsl.exe");
  assert.deepEqual(invocation.args, [
    "-d",
    "Debian",
    "--cd",
    cwd,
    "-e",
    "opencode",
    "run",
    ...specialArgs,
  ]);
  assert.equal(invocation.options.shell, false);
  assert.equal(invocation.options.cwd, cwd);
});

test("wsl invocation without a distribution omits -d", () => {
  const invocation = buildInvocation(
    { mode: "wsl", command: "wsl.exe", distro: "" },
    ["--version"],
    {
      cwd: "/work",
    },
  );
  assert.deepEqual(invocation.args, ["--cd", "/work", "-e", "opencode", "--version"]);
});

test("node invocation puts the script before the arguments", () => {
  const invocation = buildInvocation(nodeLauncher, ["run", "x y"], { cwd: repo.root });
  assert.equal(invocation.command, process.execPath);
  assert.deepEqual(invocation.args, [fakeOpenCode, "run", "x y"]);
  assert.equal(invocation.options.shell, false);
});

test("shell invocation quotes spaces and keeps safe arguments", () => {
  const launcher = { mode: "shell", command: "C:\\tools\\opencode.bat", shell: true };
  const invocation = buildInvocation(launcher, ["run", "a b", "--model=a/b"], { cwd: "." });
  assert.equal(invocation.options.shell, true);
  assert.equal(invocation.command, '"C:\\tools\\opencode.bat"');
  assert.deepEqual(invocation.args, ["run", '"a b"', "--model=a/b"]);
});

test("shell invocation refuses arguments that cmd.exe cannot pass safely", () => {
  const launcher = { mode: "shell", command: "C:\\tools\\opencode.bat", shell: true };
  for (const bad of ['x"y', "a&b", "a|b", "a<b", "a>b", "a^b", "%PATH%", "a\nb"]) {
    assert.throws(() => buildInvocation(launcher, ["run", bad], { cwd: "." }), /cmd\.exe/, bad);
  }
});

test("toWslPath converts drive paths and keeps other paths", () => {
  assert.equal(toWslPath("E:\\a\\b"), "/mnt/e/a/b");
  assert.equal(toWslPath("C:/Users/me"), "/mnt/c/Users/me");
  assert.equal(toWslPath("/home/me/repo"), "/home/me/repo");
  assert.equal(toWslPath("relative\\path"), "relative/path");
});

test("runCapture returns stdout and the exit status of a node-mode launcher", () => {
  const out = runCapture(nodeLauncher, ["--version"], { cwd: repo.root });
  assert.equal(out.status, 0);
  assert.equal(out.stdout.trim(), "1.18.3");
  assert.equal(out.error, undefined);
});

test("runCapture returns stderr and a non-zero status", () => {
  const out = runCapture(nodeLauncher, ["fail"], { cwd: repo.root });
  assert.equal(out.status, 3);
  assert.match(out.stderr, /provider exploded/);
});

test("runCapture passes special characters to the child unchanged", () => {
  const out = runCapture(nodeLauncher, specialArgs, { cwd: repo.root });
  assert.equal(out.status, 0);
  assert.deepEqual(JSON.parse(out.stdout), specialArgs);
});

test("runCapture reports an error for a missing executable", () => {
  const launcher = {
    ok: true,
    mode: "native",
    command: join(repo.root, "missing-bin"),
    prefix: [],
    shell: false,
  };
  const out = runCapture(launcher, [], { cwd: repo.root });
  assert.ok(out.error);
  assert.equal(out.status, null);
});

test("version parses the semantic version from the output", () => {
  assert.deepEqual(version(nodeLauncher, repo.root), {
    raw: "1.18.3",
    major: 1,
    minor: 18,
    patch: 3,
  });
});

test("listModels collects provider/model lines and ignores noise", () => {
  const models = listModels(nodeLauncher, repo.root);
  assert.deepEqual([...models].sort(), ["anthropic/claude-sonnet-5-5", "openai/gpt-6.1-terra"]);
});

test("listModels returns null when the command fails", () => {
  const failing = { ...nodeLauncher, prefix: [join(repo.root, "no-such-script.mjs")] };
  assert.equal(listModels(failing, repo.root), null);
});

test("listProviders reads the provider names and login types", () => {
  assert.deepEqual(listProviders(nodeLauncher, repo.root), [
    { name: "OpenAI", type: "oauth" },
    { name: "Anthropic", type: "api" },
  ]);
});

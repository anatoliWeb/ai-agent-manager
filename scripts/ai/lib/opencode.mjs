import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { isManagerEnvName } from "./context.mjs";

function whereOnWindows(name) {
  const out = spawnSync("where.exe", [name], { encoding: "utf8" });
  if (out.status !== 0) return [];
  return out.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

function whichOnPosix(name) {
  const out = spawnSync("sh", ["-c", 'command -v "$1"', "sh", name], { encoding: "utf8" });
  return out.status === 0 ? out.stdout.trim().split(/\r?\n/).filter(Boolean) : [];
}

export function toWslPath(winPath) {
  const match = /^([A-Za-z]):[\\/](.*)$/.exec(winPath);
  if (!match) return winPath.replace(/\\/g, "/");
  return `/mnt/${match[1].toLowerCase()}/${match[2].replace(/\\/g, "/")}`;
}

export function resolveLauncher(settings, env = process.env, platform = process.platform) {
  const configured = settings.openCode?.bin || env.AI_OPENCODE_BIN || "";
  const distro = settings.openCode?.wslDistro || env.AI_OPENCODE_WSL_DISTRO || "";
  if (/\.(mjs|cjs|js)$/i.test(configured)) {
    return {
      ok: true,
      mode: "node",
      command: process.execPath,
      prefix: [configured],
      shell: false,
      source: configured,
    };
  }
  if (platform !== "win32") {
    const bin = configured || whichOnPosix("opencode")[0];
    if (!bin) return { ok: false, reason: "opencode was not found in PATH" };
    return { ok: true, mode: "native", command: bin, prefix: [], shell: false, source: bin };
  }
  if (configured === "wsl" || (!configured && distro)) {
    return { ok: true, mode: "wsl", command: "wsl.exe", distro, source: "settings" };
  }
  const candidates = configured ? [configured] : whereOnWindows("opencode");
  if (candidates.length === 0) return { ok: false, reason: "opencode was not found by where.exe" };
  const found = candidates.find((p) => /\.exe$/i.test(p)) ?? candidates[0];
  if (/\.exe$/i.test(found))
    return { ok: true, mode: "native", command: found, prefix: [], shell: false, source: found };
  if (/\.(bat|cmd)$/i.test(found) && existsSync(found)) {
    const text = readFileSync(found, "utf8");
    const wsl =
      /\bwsl(?:\.exe)?\s+(?:(?:-d|--distribution)\s+(\S+)\s+)?(?:(?:-e|--exec)\s+)?opencode\b/i.exec(
        text,
      );
    if (wsl)
      return { ok: true, mode: "wsl", command: "wsl.exe", distro: wsl[1] ?? distro, source: found };
  }
  return { ok: true, mode: "shell", command: found, prefix: [], shell: true, source: found };
}

export function buildInvocation(launcher, args, { cwd }) {
  if (launcher.mode === "wsl") {
    const wslArgs = [];
    if (launcher.distro) wslArgs.push("-d", launcher.distro);
    wslArgs.push("--cd", cwd, "-e", "opencode", ...args);
    return { command: launcher.command, args: wslArgs, options: { cwd, shell: false } };
  }
  if (launcher.mode === "shell") {
    const unsafe = args.find((a) => /["&|<>^%\r\n]/.test(a));
    if (unsafe !== undefined) {
      throw new Error(
        'an argument contains a character that cmd.exe cannot pass safely to a .bat/.cmd launcher (one of " & | < > ^ % or a line break); point openCode.bin to the real opencode executable or use the WSL launcher',
      );
    }
    const quoted = args.map((a) => (/^[A-Za-z0-9_./:=@+-]+$/.test(a) ? a : `"${a}"`));
    return { command: `"${launcher.command}"`, args: quoted, options: { cwd, shell: true } };
  }
  return {
    command: launcher.command,
    args: [...(launcher.prefix ?? []), ...args],
    options: { cwd, shell: false },
  };
}

export function runCapture(launcher, args, { cwd, timeoutMs = 60000, env } = {}) {
  const inv = buildInvocation(launcher, args, { cwd });
  const out = spawnSync(inv.command, inv.args, {
    ...inv.options,
    env: env ?? process.env,
    encoding: "utf8",
    timeout: timeoutMs,
  });
  return {
    status: out.status,
    stdout: out.stdout ?? "",
    stderr: out.stderr ?? "",
    error: out.error,
  };
}

export function version(launcher, cwd, env) {
  const out = runCapture(launcher, ["--version"], { cwd, timeoutMs: 30000, env });
  const text = (out.stdout || out.stderr).trim();
  const match = /(\d+)\.(\d+)\.(\d+)/.exec(text);
  return match
    ? { raw: match[0], major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]) }
    : null;
}

export function listModels(launcher, cwd) {
  const out = runCapture(launcher, ["models"], { cwd, timeoutMs: 90000 });
  if (out.status !== 0) return null;
  return new Set(
    out.stdout
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => /^[\w.-]+\/\S+$/.test(l)),
  );
}

export function listProviders(launcher, cwd) {
  const out = runCapture(launcher, ["providers", "list"], { cwd, timeoutMs: 60000 });
  const text = `${out.stdout}\n${out.stderr}`
    .replace(/\[[0-9;]*m/g, "")
    .replace(new RegExp(String.fromCharCode(27), "g"), "");
  const found = [];
  for (const line of text.split(/\r?\n/)) {
    const match = /^[●*]\s+(.+?)\s+(oauth|api|env|wellknown)\s*$/i.exec(line.trim());
    if (match) found.push({ name: match[1].trim(), type: match[2].toLowerCase() });
  }
  return found;
}

export function withForwardedSettings(env, extra = []) {
  const names = [
    ...new Set([...extra, ...Object.keys(env).filter((name) => isManagerEnvName(name))]),
  ];
  const existing = String(env.WSLENV ?? "")
    .split(":")
    .filter(Boolean);
  const known = new Set(existing.map((item) => item.split("/")[0]));
  const wslenv = [...existing, ...names.filter((name) => !known.has(name))].join(":");
  return wslenv ? { ...env, WSLENV: wslenv } : { ...env };
}

export function spawnRun(launcher, args, { cwd, env, stdio = ["ignore", "pipe", "pipe"] }) {
  const inv = buildInvocation(launcher, args, { cwd });
  return spawn(inv.command, inv.args, {
    ...inv.options,
    env: withForwardedSettings(env ?? process.env),
    stdio,
  });
}

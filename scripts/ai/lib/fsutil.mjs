import { randomBytes } from "node:crypto";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname } from "node:path";

export function ensureDir(dir) {
  mkdirSync(dir, { recursive: true });
}

export function stripJsonc(text) {
  let out = "";
  let inString = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    const next = text[i + 1];
    if (inString) {
      out += ch;
      if (ch === "\\") {
        out += next ?? "";
        i += 1;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
    } else if (ch === "/" && next === "/") {
      while (i < text.length && text[i] !== "\n") i += 1;
      out += "\n";
    } else if (ch === "/" && next === "*") {
      i += 2;
      while (i < text.length && !(text[i] === "*" && text[i + 1] === "/")) i += 1;
      i += 1;
    } else {
      out += ch;
    }
  }
  return dropTrailingCommas(out);
}

function dropTrailingCommas(text) {
  let result = "";
  let inString = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      result += ch;
      if (ch === "\\") {
        result += text[i + 1] ?? "";
        i += 1;
      } else if (ch === '"') {
        inString = false;
      }
    } else if (ch === '"') {
      inString = true;
      result += ch;
    } else if (ch === ",") {
      let j = i + 1;
      while (j < text.length && /\s/.test(text[j])) j += 1;
      if (text[j] !== "}" && text[j] !== "]") result += ch;
    } else {
      result += ch;
    }
  }
  return result;
}

export function readJson(path, fallback = undefined) {
  if (!existsSync(path)) {
    if (fallback !== undefined) return fallback;
    throw new Error(`file not found: ${path}`);
  }
  const text = readFileSync(path, "utf8").replace(/^\uFEFF/, "");
  try {
    return JSON.parse(stripJsonc(text));
  } catch (error) {
    throw new Error(`invalid JSON in ${path}: ${error.message}`, { cause: error });
  }
}

export function writeFileAtomic(path, text, mode = 0o644) {
  ensureDir(dirname(path));
  const temp = `${path}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  writeFileSync(temp, text, { encoding: "utf8", mode });
  renameSync(temp, path);
}

export function writeJsonAtomic(path, value) {
  writeFileAtomic(path, `${JSON.stringify(value, null, 2)}\n`, 0o600);
}

export function appendLine(path, line, maxBytes = 1024 * 1024) {
  ensureDir(dirname(path));
  try {
    if (existsSync(path) && statSync(path).size > maxBytes) {
      const rotated = `${path}.1`;
      rmSync(rotated, { force: true });
      renameSync(path, rotated);
    }
  } catch {
    // rotation is best effort
  }
  appendFileSync(path, `${line}\n`, { encoding: "utf8", mode: 0o600 });
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function processAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
}

export async function withLock(lockPath, fn, { timeoutMs = 8000, staleMs = 30000 } = {}) {
  ensureDir(dirname(lockPath));
  const started = Date.now();
  const token = JSON.stringify({
    pid: process.pid,
    os: process.platform,
    at: Date.now(),
    id: randomBytes(6).toString("hex"),
  });
  for (;;) {
    try {
      writeFileSync(lockPath, token, { flag: "wx" });
      break;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      let seen = null;
      let stale;
      try {
        seen = readFileSync(lockPath, "utf8");
        const info = JSON.parse(seen);
        const sameOs = info.os === process.platform;
        stale = Date.now() - info.at > staleMs || (sameOs && !processAlive(info.pid));
      } catch {
        try {
          stale = Date.now() - statSync(lockPath).mtimeMs > staleMs;
        } catch {
          stale = true;
        }
      }
      if (stale) {
        try {
          if (seen === null || readFileSync(lockPath, "utf8") === seen)
            rmSync(lockPath, { force: true });
        } catch {
          // another process removed it first
        }
        continue;
      }
      if (Date.now() - started > timeoutMs) {
        throw new Error(`lock timeout: ${lockPath}`, { cause: error });
      }
      await sleep(15 + Math.floor(Math.random() * 25));
    }
  }
  try {
    return await fn();
  } finally {
    try {
      if (readFileSync(lockPath, "utf8") === token) rmSync(lockPath, { force: true });
    } catch {
      // the lock was already released
    }
  }
}

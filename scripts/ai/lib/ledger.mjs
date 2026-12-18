import { closeSync, fstatSync, openSync, readFileSync, readSync, statSync } from "node:fs";
import { appendLine, writeFileAtomic } from "./fsutil.mjs";

export const DAY_MS = 86_400_000;

const DEDUPE_WINDOW_BYTES = 512 * 1024;
const NEVER_ROTATE = Number.MAX_SAFE_INTEGER;

export function parseLines(content) {
  const records = [];
  for (const line of content.split("\n")) {
    if (!line.trim()) continue;
    try {
      const value = JSON.parse(line);
      if (value && typeof value === "object" && typeof value.at === "number") records.push(value);
    } catch {
      // damaged line
    }
  }
  return records;
}

export function dropDuplicateIds(records) {
  const seen = new Set();
  return records.filter((record) => {
    if (typeof record.id !== "string") return true;
    if (seen.has(record.id)) return false;
    seen.add(record.id);
    return true;
  });
}

export function readFileText(path) {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
}

export function readLedger(path) {
  return dropDuplicateIds(parseLines(readFileText(path)));
}

export function ledgerSize(path) {
  try {
    return statSync(path).size;
  } catch {
    return 0;
  }
}

function readTail(path, bytes) {
  let fd;
  try {
    fd = openSync(path, "r");
    const { size } = fstatSync(fd);
    const start = Math.max(0, size - bytes);
    const buffer = Buffer.alloc(size - start);
    readSync(fd, buffer, 0, buffer.length, start);
    const tail = buffer.toString("utf8");
    return start > 0 ? tail.slice(tail.indexOf("\n") + 1) : tail;
  } catch {
    return "";
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

function hasRecentId(path, id) {
  const tail = readTail(path, DEDUPE_WINDOW_BYTES);
  return tail.includes(id) && parseLines(tail).some((record) => record.id === id);
}

export function appendUnique(path, record) {
  if (record.id && hasRecentId(path, record.id)) return false;
  appendLine(path, JSON.stringify(record), NEVER_ROTATE);
  return true;
}

export function pruneLedger(path, { now, retentionDays, maxMegabytes }) {
  const limit = maxMegabytes * 1024 * 1024;
  const content = readFileText(path);
  const total = content.split("\n").filter((line) => line.trim()).length;
  const cutoff = now - retentionDays * DAY_MS;
  const lines = dropDuplicateIds(parseLines(content))
    .filter((record) => record.at >= cutoff)
    .map((record) => JSON.stringify(record));
  let size = lines.reduce((sum, line) => sum + Buffer.byteLength(line) + 1, 0);
  if (size > limit) {
    const target = limit * 0.8;
    while (lines.length > 0 && size > target) {
      size -= Buffer.byteLength(lines.shift()) + 1;
    }
  }
  const next = lines.length ? `${lines.join("\n")}\n` : "";
  if (next !== content) writeFileAtomic(path, next, 0o600);
  return { removed: total - lines.length, kept: lines.length, bytes: Buffer.byteLength(next) };
}

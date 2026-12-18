import { relative } from "node:path";
import { english } from "../i18n/localized.mjs";

const PARSE_ERRORS = [
  [/^option --(.+) needs a value$/, "common.err.optionNeedsValue"],
  [/^option --(.+) takes true or false$/, "common.err.optionBoolean"],
  [/^option --(.+) needs a positive integer$/, "common.err.positiveInt"],
  [/^unknown option --(.+)$/, "common.err.unknownOption"],
];

export function localizeParseError(t, text) {
  for (const [pattern, key] of PARSE_ERRORS) {
    const match = pattern.exec(text);
    if (match) return t(key, { name: match[1] });
  }
  return text;
}

export function failure(t, key, params, code = 2) {
  return {
    code,
    data: { ok: false, error: english(key, params) },
    lines: [`error: ${t(key, params)}`],
  };
}

export function formatDuration(ms) {
  const total = Math.max(0, Math.round(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  if (hours > 0) return `${hours}h${String(minutes).padStart(2, "0")}m`;
  if (minutes > 0) return `${minutes}m${String(seconds).padStart(2, "0")}s`;
  return `${seconds}s`;
}

export function table(rows, indent = "  ") {
  if (rows.length === 0) return [];
  const cells = rows.map((row) => row.map((cell) => String(cell ?? "")));
  const widths = cells[0].map((_, column) => Math.max(...cells.map((row) => row[column].length)));
  return cells.map((row) =>
    `${indent}${row.map((cell, column) => cell.padEnd(widths[column])).join("  ")}`.trimEnd(),
  );
}

export function relPath(root, path) {
  return relative(root, path).replace(/\\/g, "/");
}

export function isoTime(ms) {
  return typeof ms === "number" ? new Date(ms).toISOString() : null;
}

export function processAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
}

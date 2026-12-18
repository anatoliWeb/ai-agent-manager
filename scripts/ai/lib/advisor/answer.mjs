import { activeRoles } from "../registry.mjs";
import {
  CHANGE_TYPE,
  aliasProblem,
  cleanText,
  currentAssignments,
  fail,
  safeToken,
} from "./common.mjs";

const MAX_ANSWER_CHARS = 65536;
const MAX_CHANGES = 20;
const MAX_FINDINGS = 12;
export const MAX_ANALYSIS_CHARS = 4000;
const MAX_REASON = 300;
const MAX_SUMMARY = 500;
const FENCE = /^```[A-Za-z]*[ \t]*\r?\n([\s\S]*?)\r?\n?```$/;

function firstObjectEnd(text) {
  const start = text.indexOf("{");
  if (start < 0) return -1;
  let depth = 0;
  let inString = false;
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (ch === "\\") i += 1;
      else if (ch === '"') inString = false;
    } else if (ch === '"') inString = true;
    else if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

const isObject = (value) => value && typeof value === "object" && !Array.isArray(value);

export function parseAnswer(raw) {
  const invalid = (reason) =>
    fail("invalid-answer", `the model answer was rejected: ${reason}`, { reason });
  if (typeof raw !== "string" || raw.trim() === "") return invalid("empty");
  if (raw.length > MAX_ANSWER_CHARS) return invalid("too-large");
  let text = raw.trim();
  const fenced = FENCE.exec(text);
  if (fenced) text = fenced[1].trim();
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    const end = firstObjectEnd(text);
    if (end >= 0) {
      try {
        JSON.parse(text.slice(text.indexOf("{"), end + 1));
        return invalid("extra-text");
      } catch {
        return invalid("not-json");
      }
    }
    return invalid("not-json");
  }
  return isObject(value) ? { ok: true, value } : invalid("not-object");
}

export function readAnalysis(value) {
  const parts = [];
  const summary = cleanText(value.summary, 1000, { multiline: true });
  if (summary) parts.push(summary);
  const findings = Array.isArray(value.findings) ? value.findings.slice(0, MAX_FINDINGS) : [];
  for (const finding of findings) {
    const text = cleanText(typeof finding === "string" ? finding : "", 600, { multiline: true });
    if (text) parts.push(`- ${text}`);
  }
  let text = parts.join("\n");
  if (text.length > MAX_ANALYSIS_CHARS) text = `${text.slice(0, MAX_ANALYSIS_CHARS - 1)}…`;
  return text === ""
    ? fail("invalid-answer", "the model answer was rejected: no findings", {
        reason: "no-findings",
      })
    : { ok: true, text };
}

function describeItem(item) {
  return isObject(item)
    ? {
        type: cleanText(typeof item.type === "string" ? item.type : "", 40) || null,
        role: safeToken(item.role),
        to: safeToken(item.to),
      }
    : { type: null, role: null, to: null };
}

export function validateChanges(items, { registry, settings, profile, known }) {
  const roles = activeRoles(registry);
  const assignments = currentAssignments(registry, settings, profile);
  const changes = [];
  const rejected = [];
  const seen = new Set();
  const list = Array.isArray(items) ? items : [];
  list.forEach((item, index) => {
    const refuse = (code) => rejected.push({ index, code, ...describeItem(item) });
    if (index >= MAX_CHANGES) return refuse("too-many");
    if (!isObject(item)) return refuse("not-object");
    if (item.type !== CHANGE_TYPE) return refuse("unsupported-type");
    if (typeof item.role !== "string" || !roles.includes(item.role)) return refuse("unknown-role");
    if (seen.has(item.role)) return refuse("duplicate-role");
    const problem = aliasProblem(registry, settings, profile, known, item.role, item.to);
    if (problem) return refuse(problem);
    const from = assignments[item.role].alias;
    if (from === item.to) return refuse("no-change");
    seen.add(item.role);
    const expected = cleanText(typeof item.expected === "string" ? item.expected : "", MAX_REASON);
    changes.push({
      type: CHANGE_TYPE,
      role: item.role,
      from,
      to: item.to,
      reason: cleanText(typeof item.reason === "string" ? item.reason : "", MAX_REASON),
      ...(expected ? { expected: { source: "model", text: expected } } : {}),
    });
  });
  return { changes, rejected };
}

export function readRecommendation(value) {
  return {
    summary: cleanText(typeof value.summary === "string" ? value.summary : "", MAX_SUMMARY),
    items: Array.isArray(value.changes) ? value.changes : [],
  };
}

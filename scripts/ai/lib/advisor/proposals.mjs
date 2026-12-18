import { randomBytes } from "node:crypto";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { readJson, withLock, writeJsonAtomic } from "../fsutil.mjs";
import { CHANGE_TYPE, MODEL_PATTERN, fail } from "./common.mjs";

export const STATUSES = ["pending", "applied", "rejected", "rolled-back"];
export const SOURCES = ["deterministic", "ai"];
const ID_PATTERN = /^adv-\d{8}T\d{6}Z-[0-9a-f]{4}$/;
const MAX_CHANGES = 20;
const NAME = /^[A-Za-z0-9._:-]{1,64}$/;

export const proposalsDir = (ctx) => join(ctx.paths.runtime, "advisor", "proposals");
export const isProposalId = (id) => typeof id === "string" && ID_PATTERN.test(id);

export function withAdvisorLock(ctx, fn) {
  return withLock(join(ctx.paths.runtime, "advisor", "advisor.lock"), fn);
}

export function newProposalId(ctx) {
  const stamp = new Date(ctx.now())
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d+Z$/, "Z");
  for (;;) {
    const id = `adv-${stamp}-${randomBytes(2).toString("hex")}`;
    if (!existsSync(join(proposalsDir(ctx), `${id}.json`))) return id;
  }
}

const isObject = (value) => value && typeof value === "object" && !Array.isArray(value);
const isName = (value) => typeof value === "string" && NAME.test(value);
const isTime = (value) => typeof value === "string" && !Number.isNaN(Date.parse(value));

function checkChange(change, index, errors) {
  const where = `changes[${index}]`;
  if (!isObject(change)) return errors.push(`${where} is not an object`);
  if (change.type !== CHANGE_TYPE) errors.push(`${where}.type is not "${CHANGE_TYPE}"`);
  if (!isName(change.role)) errors.push(`${where}.role is invalid`);
  if (!isName(change.to)) errors.push(`${where}.to is invalid`);
  if (change.from !== null && !isName(change.from)) errors.push(`${where}.from is invalid`);
  if (typeof change.reason !== "string") errors.push(`${where}.reason is not text`);
  if (change.expected !== undefined && !isObject(change.expected)) {
    errors.push(`${where}.expected is not an object`);
  }
  return undefined;
}

function checkApplied(applied, errors) {
  if (!isObject(applied)) return errors.push("applied is missing");
  if (!isTime(applied.at)) errors.push("applied.at is invalid");
  if (typeof applied.backup !== "string") errors.push("applied.backup is invalid");
  if (!Array.isArray(applied.changes) || applied.changes.length === 0) {
    return errors.push("applied.changes is empty");
  }
  applied.changes.forEach((item, index) => {
    const ok =
      isObject(item) &&
      isName(item.role) &&
      isName(item.to) &&
      isName(item.after) &&
      (item.before === null || isName(item.before)) &&
      (item.from === null || isName(item.from));
    if (!ok) errors.push(`applied.changes[${index}] is invalid`);
  });
  return undefined;
}

export function checkProposal(value, id) {
  const errors = [];
  if (!isObject(value)) return ["the file is not a JSON object"];
  if (value.id !== id) errors.push("id differs from the file name");
  if (!isTime(value.createdAt)) errors.push("createdAt is invalid");
  if (!SOURCES.includes(value.source)) errors.push("source is invalid");
  if (
    value.source === "ai" &&
    !(typeof value.model === "string" && MODEL_PATTERN.test(value.model))
  ) {
    errors.push("model is invalid");
  }
  if (value.source === "deterministic" && value.model !== null) errors.push("model must be null");
  if (typeof value.summary !== "string") errors.push("summary is not text");
  if (!STATUSES.includes(value.status)) errors.push("status is invalid");
  if (!Array.isArray(value.changes) || value.changes.length === 0) {
    errors.push("changes is empty");
  } else if (value.changes.length > MAX_CHANGES) {
    errors.push("changes has too many items");
  } else {
    value.changes.forEach((change, index) => checkChange(change, index, errors));
  }
  if (value.status === "applied" || value.status === "rolled-back") {
    checkApplied(value.applied, errors);
  }
  if (value.status === "rolled-back" && !isTime(value.rolledBack?.at)) {
    errors.push("rolledBack.at is invalid");
  }
  return errors;
}

export function readProposal(ctx, id) {
  if (!isProposalId(id))
    return fail("invalid-id", "the proposal id is not valid", { id: String(id) });
  const path = join(proposalsDir(ctx), `${id}.json`);
  if (!existsSync(path)) return fail("not-found", `proposal ${id} does not exist`, { id });
  let value;
  try {
    value = readJson(path);
  } catch {
    return fail("invalid-proposal", `proposal ${id} is damaged: the file is not valid JSON`, {
      id,
      errors: ["the file is not valid JSON"],
    });
  }
  const errors = checkProposal(value, id);
  if (errors.length > 0) {
    return fail("invalid-proposal", `proposal ${id} is damaged: ${errors[0]}`, { id, errors });
  }
  return { ok: true, proposal: value };
}

export function writeProposal(ctx, proposal) {
  writeJsonAtomic(join(proposalsDir(ctx), `${proposal.id}.json`), proposal);
  return proposal;
}

export function summaryOf(proposal) {
  return {
    id: proposal.id,
    createdAt: proposal.createdAt,
    source: proposal.source,
    model: proposal.model,
    status: proposal.status,
    summary: proposal.summary,
    changes: proposal.changes.length,
    roles: proposal.changes.map((change) => change.role),
  };
}

export function listStoredProposals(ctx) {
  const dir = proposalsDir(ctx);
  const proposals = [];
  const damaged = [];
  if (!existsSync(dir)) return { proposals, damaged };
  for (const file of readdirSync(dir).filter((name) => name.endsWith(".json"))) {
    const id = file.slice(0, -".json".length);
    const read = readProposal(ctx, id);
    if (read.ok) proposals.push(summaryOf(read.proposal));
    else damaged.push({ file, error: read.error });
  }
  proposals.sort((a, b) => b.id.localeCompare(a.id));
  return { proposals, damaged };
}

export function createProposal(
  ctx,
  { source, model = null, summary, changes, rejected = [], profile },
) {
  const proposal = {
    id: newProposalId(ctx),
    version: 1,
    createdAt: new Date(ctx.now()).toISOString(),
    source,
    model,
    profile,
    summary,
    changes,
    rejectedChanges: rejected,
    status: "pending",
  };
  return writeProposal(ctx, proposal);
}

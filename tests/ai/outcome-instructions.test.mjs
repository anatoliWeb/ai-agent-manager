import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test, { after } from "node:test";
import { runCli } from "../../scripts/ai/lib/cli/index.mjs";
import { frontmatter, loadRegistry, validateRegistry } from "../../scripts/ai/lib/registry.mjs";
import { makeRepo } from "./helpers.mjs";

const repo = makeRepo();
after(() => repo.cleanup());

const role = (name) => readFileSync(join(repo.root, ".opencode", "agents", `${name}.md`), "utf8");

function bashRules(name) {
  const rules = [];
  let section = null;
  for (const line of frontmatter(role(name)).split(/\r?\n/)) {
    const top = /^ {2}(\w+):/.exec(line);
    if (top) section = top[1];
    const rule = /^ {4}"([^"]+)":\s*(\w+)\s*$/.exec(line);
    if (rule && section === "bash") rules.push([rule[1], rule[2]]);
  }
  return rules;
}

function decide(name, command) {
  let decision = "ask";
  for (const [pattern, value] of bashRules(name)) {
    const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*");
    if (new RegExp(`^${escaped}$`).test(command)) decision = value;
  }
  return decision;
}

test("the orchestrator is told to record the outcome of every OpenSpec task", () => {
  const text = role("orchestrator");
  assert.match(text, /task begin <id> --openspec <change>\/<task>/);
  assert.match(text, /task accept <id>/);
  assert.match(text, /task reject <id>/);
  assert.match(text, /task fail <id>/);
  assert.match(text, /task test <id>/);
  assert.match(text, /task review <id>/);
  assert.match(text, /A finished answer is never an acceptance/);
  assert.match(text, /never edit the outcome files by hand/);
  assert.match(text, /npm run ai-agent -- task/);
});

test("the reviewer reports a verdict for task review and never accepts a task", () => {
  const text = role("reviewer");
  assert.match(text, /task review/);
  assert.match(text, /never accepts a task/);
  assert.equal(decide("reviewer", "npm run ai-agent -- task accept T1"), "deny");
});

test("the orchestrator may run only the task commands of the package script", () => {
  assert.equal(decide("orchestrator", "npm run ai-agent -- task begin T1 --openspec c/1"), "allow");
  assert.equal(decide("orchestrator", "npm run ai-agent -- task accept T1"), "allow");
  for (const command of [
    "npm run ai-agent -- task accept T1 > outcomes.jsonl",
    "npm run ai-agent -- task accept T1 --output x",
    "npm run ai-agent -- install --force",
    "npm run ai-agent -- config set web.enabled true",
    "npm run build",
    "node scripts/ai/ai-agent.mjs task accept T1",
    "rm -rf /",
    "git push",
  ]) {
    assert.notEqual(decide("orchestrator", command), "allow", command);
  }
});

test("the instructions name no model or provider and the registry stays valid", () => {
  for (const name of ["orchestrator", "reviewer"]) {
    assert.doesNotMatch(role(name), /\b(openai|anthropic|gpt|claude)\b/i, name);
    assert.doesNotMatch(frontmatter(role(name)), /^\s*(model|variant)\s*:/m, name);
  }
  const ctx = repo.ctx();
  assert.deepEqual(validateRegistry(ctx, loadRegistry(ctx)).errors, []);
});

test("every task command named in the instructions exists in the command line", async () => {
  const out = [];
  const code = await runCli(["task", "--help"], {
    io: { out: (line) => out.push(line), err: (line) => out.push(line) },
    env: {},
  });
  assert.equal(code, 0);
  const usage = out.join("\n");
  for (const word of [
    "begin",
    "accept",
    "reject",
    "fail",
    "abandon",
    "test",
    "review",
    "--openspec",
  ]) {
    assert.ok(usage.includes(word), word);
  }
});

// This models the STATIC rules of the role file only. It assumes the documented
// OpenCode behaviour: a command line is parsed into command nodes (split at ;, &&,
// ||, |, & and line breaks, with $(...) and backtick bodies as nodes of their own) and
// every node is matched against the rules separately. It does not model OpenCode's
// parser, so it cannot show that a given build really splits the command.
function nodesOf(command) {
  const nodes = [];
  const inner = /\$\(([^)]*)\)|`([^`]*)`/g;
  for (const match of command.matchAll(inner)) nodes.push(match[1] ?? match[2]);
  const outer = command.replace(inner, " ");
  nodes.push(...outer.split(/;|&&|\|\||\||&|\r?\n/));
  return nodes.map((node) => node.trim()).filter(Boolean);
}

function decideAll(name, command) {
  const decisions = nodesOf(command).map((node) => decide(name, node));
  if (decisions.includes("deny")) return "deny";
  if (decisions.includes("ask")) return "ask";
  return "allow";
}

test("a chained, piped or substituted command is not covered by the task allow rule", () => {
  const task = "npm run ai-agent -- task accept T1";
  assert.equal(decideAll("orchestrator", task), "allow");
  for (const command of [
    `${task}; rm x`,
    `${task} && curl http://example.invalid/x`,
    `${task} || echo done`,
    `${task} | sh`,
    `${task} & node evil.mjs`,
    `${task}\nrm x`,
    `${task} $(rm x)`,
    `${task} \`rm x\``,
    `${task} > outcomes.jsonl`,
    `${task} --note "$(cat auth.json)"`,
    `echo $(${task})`,
  ]) {
    assert.notEqual(decideAll("orchestrator", command), "allow", JSON.stringify(command));
  }
});

test("--root after task stays inside the allow rule, as the security notes say", () => {
  assert.equal(
    decideAll("orchestrator", "npm run ai-agent -- task accept T1 --root ../other"),
    "allow",
  );
  assert.equal(
    decideAll("orchestrator", "npm run ai-agent -- task begin T2 --root /srv/p"),
    "allow",
  );
});

test("git read commands cannot run an external diff or read outside the repository", () => {
  for (const role of ["orchestrator", "reviewer", "security", "researcher"]) {
    for (const command of [
      "git diff --no-index a b",
      "git diff --ext-diff",
      "git log -p --textconv",
      "git show --textconv HEAD:file",
      "git diff --output=x",
    ]) {
      assert.equal(decide(role, command), "deny", `${role}: ${command}`);
    }
    assert.equal(decide(role, "git diff HEAD~1"), "allow", role);
  }
});

test("the six editing roles also guard the engine and .opencode inside any folder", () => {
  for (const name of ["developer", "frontend", "backend", "devops", "documentation", "qa"]) {
    const front = frontmatter(role(name));
    for (const path of [".opencode/**", "**/.opencode/**", "scripts/ai/**", "**/scripts/ai/**"]) {
      assert.match(
        front,
        new RegExp(`^ {4}"${path.replaceAll("*", "\\*")}": ask$`, "m"),
        `${name}: ${path}`,
      );
    }
    assert.match(front, /^ {4}"\*": allow$/m, name);
  }
});

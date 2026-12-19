import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  analyzePreflight,
  loadPreflightConfig,
  parseRuntimeTools,
  permissionAction,
} from "../../scripts/ai/lib/preflight.mjs";

const config = loadPreflightConfig({
  paths: {
    config: join(dirname(fileURLToPath(import.meta.url)), "..", "..", ".opencode", "config"),
  },
});
const analyze = (options) => analyzePreflight({ config, ...options });

const rules = (permission, entries) =>
  entries.map(([pattern, action]) => ({ permission, pattern, action }));

const safeBash = [
  ["*", "ask"],
  ["git status*", "allow"],
  ["git --version*", "allow"],
  ["node --version*", "allow"],
  ["node --test*", "allow"],
  ["pnpm test*", "allow"],
  ["pnpm run build*", "allow"],
  ["npm test*", "allow"],
  ["npm run build*", "allow"],
  ["git reset --hard*", "deny"],
  ["git clean*", "deny"],
  ["git push --force*", "deny"],
  ["rm -rf*", "deny"],
];

function validAgents() {
  return {
    orchestrator: {
      permission: [
        ...rules("bash", [
          ["*", "deny"],
          ["git status*", "allow"],
          ["git --version*", "allow"],
          ["git reset --hard*", "deny"],
          ["git clean*", "deny"],
          ["git push --force*", "deny"],
          ["rm -rf*", "deny"],
        ]),
        ...rules("task", [
          ["*", "deny"],
          ["developer", "allow"],
        ]),
      ],
      tools: { bash: true },
    },
    developer: {
      permission: [
        ...rules("bash", safeBash),
        ...rules("edit", [
          ["*", "allow"],
          [".opencode/**", "ask"],
        ]),
      ],
      tools: { bash: true },
    },
  };
}

describe("runtime preflight", () => {
  it("parses paths for available and missing tools", () => {
    assert.deepEqual(
      parseRuntimeTools("__cwd=/workspace\n git=/usr/bin/git\nnode=\npnpm=/opt/pnpm\n"),
      {
        cwd: "/workspace",
        git: "/usr/bin/git",
        node: null,
        pnpm: "/opt/pnpm",
      },
    );
  });

  it("uses last-matching OpenCode rule and wildcard matching", () => {
    const entries = [
      { permission: "bash", pattern: "*", action: "ask" },
      { permission: "bash", pattern: "pnpm test*", action: "allow" },
      { permission: "bash", pattern: "pnpm test --unsafe*", action: "deny" },
    ];
    assert.equal(permissionAction(entries, "bash", "pnpm test"), "allow");
    assert.equal(permissionAction(entries, "bash", "pnpm test --unsafe"), "deny");
  });

  it("passes only when runtime tools, safe commands and delegation are ready", () => {
    const result = analyze({
      tools: { git: "/usr/bin/git", node: "/usr/bin/node", bash: "/usr/bin/bash" },
      agents: validAgents(),
      roles: ["orchestrator", "developer"],
    });
    assert.equal(result.ok, true, JSON.stringify(result.issues));
    assert.deepEqual(result.issues, []);
  });

  it("blocks missing runtime tools before a model prompt", () => {
    const result = analyze({
      tools: { git: null, node: null, bash: "/usr/bin/bash" },
      agents: validAgents(),
      roles: ["orchestrator", "developer"],
    });
    assert.equal(result.ok, false);
    assert.deepEqual(
      result.issues
        .filter((issue) => issue.key === "run.preflight.missingTool")
        .map((issue) => issue.params.tool),
      ["git", "node"],
    );
  });

  it("optional tools missing or broken never block a run", () => {
    const result = analyze({
      tools: {
        git: "/usr/bin/git",
        node: "/usr/bin/node",
        bash: "/usr/bin/bash",
        nodeMajor: 22,
        pnpm: "/opt/pnpm",
        pwsh: null,
        powershell: null,
        broken: ["pnpm"],
      },
      agents: validAgents(),
      roles: ["orchestrator", "developer"],
    });
    assert.equal(result.ok, true, JSON.stringify(result.issues));
    assert.ok(result.warnings.some((w) => w.key === "run.preflight.brokenOptionalTool"));
  });

  it("blocks a required tool that is found but does not run", () => {
    const result = analyze({
      tools: {
        git: "/usr/bin/git",
        node: "/usr/bin/node",
        bash: "/usr/bin/bash",
        pnpm: "/opt/pnpm",
        broken: ["pnpm"],
      },
      agents: validAgents(),
      roles: ["orchestrator", "developer"],
      requiredTools: ["git", "node", "bash", "pnpm"],
    });
    assert.ok(
      result.issues.some((i) => i.key === "run.preflight.brokenTool" && i.params.tool === "pnpm"),
    );
  });

  it("blocks Node.js older than 20 and parses the probe output", () => {
    const tools = parseRuntimeTools("node=/usr/bin/node\n__nodemajor=18\n__broken_pnpm=1\n");
    assert.deepEqual(tools, { node: "/usr/bin/node", nodeMajor: 18, broken: ["pnpm"] });
    const result = analyze({
      tools: { ...tools, git: "/usr/bin/git", bash: "/usr/bin/bash" },
      agents: validAgents(),
      roles: ["orchestrator", "developer"],
    });
    assert.ok(result.issues.some((i) => i.key === "run.preflight.nodeVersion"));
  });

  it("checks the package manager required by the workspace", () => {
    const result = analyze({
      tools: { git: "/usr/bin/git", node: "/usr/bin/node", bash: "/usr/bin/bash", pnpm: null },
      agents: validAgents(),
      roles: ["orchestrator", "developer"],
      requiredTools: ["git", "node", "bash", "pnpm"],
    });
    assert.ok(
      result.issues.some(
        (issue) => issue.key === "run.preflight.missingTool" && issue.params.tool === "pnpm",
      ),
    );
  });

  it("blocks when the probed shell is not in the intended project workspace", () => {
    const result = analyze({
      tools: {
        git: "/usr/bin/git",
        node: "/usr/bin/node",
        bash: "/usr/bin/bash",
        cwd: "/tmp",
      },
      agents: validAgents(),
      roles: ["orchestrator", "developer"],
      cwd: "/workspace/project",
    });
    assert.ok(result.issues.some((issue) => issue.key === "run.preflight.cwdMismatch"));
  });

  it("blocks an effective permission ask for required build/test commands", () => {
    const agents = validAgents();
    agents.developer.permission = [
      ...rules("bash", [
        ["*", "ask"],
        ["git status*", "allow"],
      ]),
      ...rules("edit", [["*", "allow"]]),
    ];
    const result = analyze({
      tools: { git: "/usr/bin/git", node: "/usr/bin/node", bash: "/usr/bin/bash" },
      agents,
      roles: ["orchestrator", "developer"],
    });
    assert.equal(result.ok, false);
    assert.ok(
      result.issues.some(
        (issue) =>
          issue.key === "run.preflight.commandPermission" &&
          issue.params.role === "developer" &&
          issue.params.command === "node --test tests/example.test.mjs",
      ),
    );
  });

  it("requires explicit denies and does not accept a global allow-all shell policy", () => {
    const agents = validAgents();
    agents.developer.permission = [
      ...rules("bash", [["*", "allow"]]),
      ...rules("edit", [["*", "allow"]]),
    ];
    const result = analyze({
      tools: { git: "/usr/bin/git", node: "/usr/bin/node", bash: "/usr/bin/bash" },
      agents,
      roles: ["orchestrator", "developer"],
    });
    assert.equal(result.ok, false);
    assert.ok(result.issues.some((issue) => issue.key === "run.preflight.dangerNotDenied"));
  });
});

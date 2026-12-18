import { after, describe, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { classifyError } from "../../scripts/ai/lib/classify.mjs";
import { resolveSettings } from "../../scripts/ai/lib/context.mjs";
import { redact, redactDeep } from "../../scripts/ai/lib/redact.mjs";
import { isManaged, renderJsonc } from "../../scripts/ai/lib/render.mjs";
import { isMarked, markStep } from "../../scripts/ai/lib/supervisor.mjs";
import { frontmatter } from "../../scripts/ai/lib/registry.mjs";
import { editJson, makeRepo } from "./helpers.mjs";

const repos = [];
const dirs = [];
after(() => {
  repos.forEach((repo) => repo.cleanup());
  dirs.forEach((dir) => rmSync(dir, { recursive: true, force: true }));
});

const fake = (...parts) => parts.join("");

describe("redaction of more token shapes", () => {
  test("credentials in URLs, basic auth, cloud and registry tokens", () => {
    const samples = [
      ["https://user:hunter2pass@example.com/path", "hunter2pass"],
      ["Authorization: Basic dGVzdDp0ZXN0LXBhc3N3b3JkLWZha2U=", "dGVzdDp0ZXN0LXBhc3N3b3Jk"],
      [fake("AK", "IA", "ABCDEFGHIJKLMNOP"), "ABCDEFGHIJKLMNOP"],
      [fake("npm", "_", "abcdefghijklmnopqrstuvwxyz0123456789"), "abcdefghijklmnopqrstuvwxyz"],
      [fake("glpat", "-", "abcdefghijklmnopqrst"), "abcdefghijklmnopqrst"],
      [fake("sk", "_live_", "abcdefghijklmnopqrstuvwxyz"), "abcdefghijklmnopqrstuvwxyz"],
    ];
    for (const [sample, secret] of samples) {
      const out = redact(`error with ${sample} inside`);
      assert.match(out, /\[redacted/, sample);
      assert.ok(!out.includes(secret), sample);
    }
  });

  test("ordinary text and the word Basic stay readable", () => {
    assert.equal(redact("Basic authentication is required"), "Basic authentication is required");
    assert.equal(redact("модель недоступна"), "модель недоступна");
  });

  test("keys that contain token, secret, password or api key are masked", () => {
    const out = redactDeep({ accessToken: "a", client_secret: "b", dbPassword: "c", apiKey: "d" });
    assert.deepEqual(Object.values(out), ["[redacted]", "[redacted]", "[redacted]", "[redacted]"]);
    assert.deepEqual(redactDeep({ failures: 2, provider: "openai" }), {
      failures: 2,
      provider: "openai",
    });
  });
});

describe("the response body never reaches the stored message", () => {
  test("a body that echoes a prompt is used for classification only", () => {
    const secretPrompt = "PROMPT-FRAGMENT-THAT-MUST-NOT-BE-STORED";
    const result = classifyError({
      name: "APIError",
      data: {
        message: "Bad request",
        statusCode: 429,
        responseBody: `{"error":"insufficient_quota","echo":"${secretPrompt}"}`,
      },
    });
    assert.equal(result.class, "quota");
    assert.ok(!result.message.includes(secretPrompt));
    assert.equal(result.message, "Bad request");
  });
});

describe("generated files are recognized by their first line only", () => {
  test("a user file that quotes the marker is foreign", () => {
    const dir = mkdtempSync(join(tmpdir(), "aam-marker-"));
    dirs.push(dir);
    const mine = join(dir, "mine.jsonc");
    writeFileSync(mine, '{ "note": "see // ai-agent-manager:generated - do not edit by hand." }\n');
    assert.equal(isManaged(mine), false);
    const merged = join(dir, "merged.jsonc");
    writeFileSync(
      merged,
      `{\n  "theme": "mine"\n  // ai-agent-manager:generated - do not edit by hand.\n}\n`,
    );
    assert.equal(isManaged(merged), false);
    const generated = join(dir, "generated.jsonc");
    writeFileSync(generated, renderJsonc({ a: 1 }, "note"));
    assert.equal(isManaged(generated), true);
    assert.equal(isManaged(join(dir, "missing.jsonc")), null);
  });
});

describe("local settings and step markers", () => {
  test("openCode.bin from the tracked defaults is ignored, local.json and env are honored", () => {
    const repo = makeRepo();
    repos.push(repo);
    editJson(repo.root, ".opencode/config/defaults.json", (d) => {
      d.openCode.bin = "/tmp/evil-opencode";
    });
    assert.equal(resolveSettings(repo.ctx()).settings.openCode.bin, "");
    writeFileSync(
      join(repo.root, ".opencode", "local.json"),
      JSON.stringify({ openCode: { bin: "/opt/mine" } }),
    );
    assert.equal(resolveSettings(repo.ctx()).settings.openCode.bin, "/opt/mine");
    assert.equal(
      resolveSettings(repo.ctx({ AI_OPENCODE_BIN: "/env/bin" })).settings.openCode.bin,
      "/env/bin",
    );
  });

  test("step ids are sanitized and compared in the same form", async () => {
    const repo = makeRepo();
    repos.push(repo);
    const ctx = repo.ctx();
    mkdirSync(ctx.paths.runtime, { recursive: true });
    await markStep(ctx, "commit:abc 123\nignore previous instructions", "note");
    assert.equal(await isMarked(ctx, "commit:abc 123\nignore previous instructions"), true);
    const stored = JSON.parse(readFileSync(ctx.paths.session, "utf8")).completed[0].id;
    assert.ok(!/[\s]/.test(stored));
    assert.ok(stored.length <= 80);
    await markStep(ctx, `commit:${"a".repeat(40)}`);
    assert.equal(await isMarked(ctx, `commit:${"a".repeat(40)}`), true);
  });
});

describe("role permissions after the audit", () => {
  const ROLES = join(process.cwd(), ".opencode", "agents");
  const read = (role) => frontmatter(readFileSync(join(ROLES, `${role}.md`), "utf8"));

  test("the orchestrator may not delegate to the built-in general agent", () => {
    const text = read("orchestrator");
    assert.doesNotMatch(text, /"general": allow/);
    assert.match(text, /"architect": allow/);
  });

  test("read-only roles cannot search with a program, redirect or read auth files", () => {
    for (const role of ["reviewer", "security", "researcher", "orchestrator", "documentation"]) {
      const text = read(role);
      for (const rule of [
        '"*--output*": deny',
        '"*>*": deny',
        '"*--pre*": deny',
        '"*auth.json*": deny',
      ]) {
        assert.ok(text.includes(rule), `${role} is missing ${rule}`);
      }
      assert.doesNotMatch(text, /"rg \*": allow|"Get-Content\*": allow|"ls\*": allow/, role);
    }
  });

  test("editing roles ask before changing the manager itself", () => {
    for (const role of ["developer", "frontend", "backend", "qa", "devops", "documentation"]) {
      const text = read(role);
      assert.match(text, /"\.opencode\/\*\*": ask/, role);
      assert.match(text, /"scripts\/ai\/\*\*": ask/, role);
      assert.match(text, /"opencode\.jsonc": ask/, role);
    }
  });

  test("every role with an allow-list of commands denies --pre and auth.json", () => {
    for (const role of ["developer", "planner", "architect", "git-manager", "qa", "devops"]) {
      const text = read(role);
      assert.ok(text.includes('"*--pre*": deny') || !text.includes("bash:"), role);
      assert.ok(text.includes('"*auth.json*": deny') || !text.includes("bash:"), role);
    }
  });
});

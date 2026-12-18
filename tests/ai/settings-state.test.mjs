import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { resolveSettings, setLocal } from "../../scripts/ai/lib/context.mjs";
import { appendLine, readJson } from "../../scripts/ai/lib/fsutil.mjs";
import {
  logEvent,
  readSession,
  readState,
  updateSession,
  updateState,
} from "../../scripts/ai/lib/state.mjs";
import { makeRepo, NOW } from "./helpers.mjs";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function withRepo(body) {
  return async () => {
    const repo = makeRepo();
    try {
      await body(repo);
    } finally {
      repo.cleanup();
    }
  };
}

test(
  "defaults apply when nothing overrides them",
  withRepo((repo) => {
    const { settings, sources } = resolveSettings(repo.ctx());
    assert.equal(settings.profile, "hybrid");
    assert.equal(settings.autoFallback, true);
    assert.equal(settings.maxRetries, 2);
    assert.equal(settings.providerCooldownSeconds, 300);
    assert.equal(sources.profile, "defaults");
    assert.equal(sources.maxRetries, "defaults");
  }),
);

test(
  "local.json overrides defaults and is reported as the source",
  withRepo((repo) => {
    setLocal(repo.ctx(), { profile: "gpt-only", maxRetries: 4 });
    const { settings, sources } = resolveSettings(repo.ctx());
    assert.equal(settings.profile, "gpt-only");
    assert.equal(settings.maxRetries, 4);
    assert.equal(sources.profile, "local");
    assert.equal(sources.maxRetries, "local");
    assert.equal(sources.autoFallback, "defaults");
  }),
);

test(
  "environment variables override local.json and defaults",
  withRepo((repo) => {
    setLocal(repo.ctx(), { profile: "gpt-only", disabledProviders: [] });
    const env = {
      AI_PROFILE: "claude-only",
      AI_AUTO_FALLBACK: "false",
      AI_MAX_RETRIES: "5",
      AI_OPENAI_ENABLED: "0",
      AI_PROVIDER_COOLDOWN_SECONDS: "60",
    };
    const { settings, sources } = resolveSettings(repo.ctx(env));
    assert.equal(settings.profile, "claude-only");
    assert.equal(settings.autoFallback, false);
    assert.equal(settings.maxRetries, 5);
    assert.deepEqual(settings.disabledProviders, ["gpt"]);
    assert.equal(settings.providerCooldownSeconds, 60);
    assert.equal(sources.profile, "env AI_PROFILE");
    assert.equal(sources.autoFallback, "env AI_AUTO_FALLBACK");
    assert.equal(sources.maxRetries, "env AI_MAX_RETRIES");
    assert.equal(sources.disabledProviders, "env AI_OPENAI_ENABLED");
    assert.equal(sources.providerCooldownSeconds, "env AI_PROVIDER_COOLDOWN_SECONDS");
  }),
);

test(
  "boolean environment values accept common true spellings",
  withRepo((repo) => {
    setLocal(repo.ctx(), { disabledProviders: ["claude"] });
    for (const value of ["1", "true", "YES", "on"]) {
      const { settings } = resolveSettings(repo.ctx({ AI_ANTHROPIC_ENABLED: value }));
      assert.deepEqual(settings.disabledProviders, [], value);
    }
    for (const value of ["0", "false", "no", "off"]) {
      const { settings } = resolveSettings(repo.ctx({ AI_ANTHROPIC_ENABLED: value }));
      assert.deepEqual(settings.disabledProviders, ["claude"], value);
    }
  }),
);

test(
  "empty environment values are ignored",
  withRepo((repo) => {
    const { settings, sources } = resolveSettings(repo.ctx({ AI_PROFILE: "", AI_MAX_RETRIES: "" }));
    assert.equal(settings.profile, "hybrid");
    assert.equal(sources.profile, "defaults");
    assert.equal(settings.maxRetries, 2);
  }),
);

test(
  "local openCode settings merge with the defaults and AI_OPENCODE_BIN wins",
  withRepo((repo) => {
    setLocal(repo.ctx(), { openCode: { wslDistro: "Debian" } });
    const local = resolveSettings(repo.ctx()).settings.openCode;
    assert.equal(local.wslDistro, "Debian");
    assert.equal(local.testedMajor, 1);
    const env = resolveSettings(repo.ctx({ AI_OPENCODE_BIN: "/opt/opencode" })).settings.openCode;
    assert.equal(env.bin, "/opt/opencode");
    assert.equal(env.wslDistro, "Debian");
  }),
);

test(
  "resolving settings does not write files",
  withRepo((repo) => {
    resolveSettings(repo.ctx({ AI_PROFILE: "gpt-only" }));
    assert.deepEqual(readdirSync(join(repo.root, ".opencode")).sort(), [
      "agents",
      "config",
      "profiles",
    ]);
  }),
);

test(
  "setLocal merges patches and keeps unrelated keys",
  withRepo((repo) => {
    const ctx = repo.ctx();
    setLocal(ctx, { profile: "economy", custom: { keep: true } });
    const next = setLocal(ctx, { maxRetries: 3 });
    assert.deepEqual(next, { profile: "economy", custom: { keep: true }, maxRetries: 3 });
    assert.deepEqual(readJson(ctx.paths.local), next);
    setLocal(ctx, { profile: "quality" });
    assert.equal(readJson(ctx.paths.local).custom.keep, true);
    assert.equal(readJson(ctx.paths.local).profile, "quality");
  }),
);

test(
  "readState returns an empty state when the file is missing",
  withRepo((repo) => {
    const state = readState(repo.ctx());
    assert.equal(state.version, 1);
    assert.deepEqual(state.providers, {});
    assert.deepEqual(state.models, {});
    assert.equal(state.effectiveProfile, null);
  }),
);

test(
  "readState ignores a file with an unknown version or shape",
  withRepo((repo) => {
    const ctx = repo.ctx();
    mkdirSync(ctx.paths.runtime, { recursive: true });
    for (const content of [
      '{"version": 2, "providers": {"gpt": {}}}',
      "[]",
      "null",
      '"text"',
      "{}",
    ]) {
      writeFileSync(ctx.paths.state, content);
      const state = readState(ctx);
      assert.equal(state.version, 1, content);
      assert.deepEqual(state.providers, {}, content);
    }
  }),
);

test(
  "six parallel updateState calls are all applied and the file stays valid",
  withRepo(async (repo) => {
    const ctx = repo.ctx();
    await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        updateState(ctx, async (state) => {
          const before = Object.keys(state.providers).length;
          await sleep(8);
          state.providers[`p${i}`] = { order: before };
          state.counter = (state.counter ?? 0) + 1;
        }),
      ),
    );
    const state = readJson(ctx.paths.state);
    assert.equal(state.counter, 6);
    assert.deepEqual(Object.keys(state.providers).sort(), ["p0", "p1", "p2", "p3", "p4", "p5"]);
    assert.deepEqual(
      Object.values(state.providers)
        .map((p) => p.order)
        .sort(),
      [0, 1, 2, 3, 4, 5],
    );
    assert.equal(state.version, 1);
    assert.equal(state.updatedAt, NOW);
    assert.deepEqual(readdirSync(ctx.paths.runtime), ["state.json"]);
  }),
);

test(
  "updateState returns the callback result and releases the lock after an error",
  withRepo(async (repo) => {
    const ctx = repo.ctx();
    assert.equal(await updateState(ctx, () => "result"), "result");
    await assert.rejects(
      updateState(ctx, (state) => {
        state.providers.broken = {};
        throw new Error("boom");
      }),
      /boom/,
    );
    assert.deepEqual(readState(ctx).providers, {});
    assert.equal(await updateState(ctx, () => "next"), "next");
  }),
);

test(
  "logEvent writes a JSON line with the injected time",
  withRepo((repo) => {
    const ctx = repo.ctx();
    const entry = logEvent(ctx, "provider-opened", {
      provider: "claude",
      class: "quota",
      status: 429,
    });
    const lines = readFileSync(ctx.paths.log, "utf8").trim().split("\n");
    assert.equal(lines.length, 1);
    const parsed = JSON.parse(lines[0]);
    assert.equal(parsed.at, new Date(NOW).toISOString());
    assert.equal(parsed.event, "provider-opened");
    assert.equal(parsed.provider, "claude");
    assert.deepEqual(parsed, entry);
  }),
);

test(
  "logEvent redacts secrets and omits prompts, headers and bodies",
  withRepo((repo) => {
    const ctx = repo.ctx();
    const fakeKey = ["sk", "test", "fake0123456789abcdefABCDEF"].join("-");
    logEvent(ctx, "error", {
      message: `Incorrect API key ${fakeKey}`,
      token: "fake-example-token-value",
      prompt: "write the secret plan",
      headers: { authorization: `Bearer ${fakeKey}` },
      responseBody: `{"key":"${fakeKey}"}`,
      nested: { detail: `url?token=${fakeKey}` },
    });
    const text = readFileSync(ctx.paths.log, "utf8");
    assert.ok(!text.includes(fakeKey));
    assert.ok(!text.includes("fake-example-token-value"));
    assert.ok(!text.includes("secret plan"));
    const parsed = JSON.parse(text);
    assert.equal(parsed.prompt, "[omitted]");
    assert.equal(parsed.headers, "[omitted]");
    assert.equal(parsed.token, "[redacted]");
  }),
);

test(
  "logEvent creates a missing directory and never throws when the path is unusable",
  withRepo((repo) => {
    const ctx = repo.ctx();
    logEvent(ctx, "first");
    assert.ok(readFileSync(ctx.paths.log, "utf8").includes('"event":"first"'));

    const blocked = makeRepo();
    try {
      const blockedCtx = blocked.ctx();
      writeFileSync(blockedCtx.paths.runtime, "a file where a directory is expected");
      assert.doesNotThrow(() => logEvent(blockedCtx, "lost", { provider: "gpt" }));
    } finally {
      blocked.cleanup();
    }
  }),
);

test(
  "the log rotates when it exceeds the size limit",
  withRepo((repo) => {
    const path = join(repo.root, "logs", "log.jsonl");
    appendLine(path, "a".repeat(40), 50);
    appendLine(path, "b".repeat(40), 50);
    assert.equal(readdirSync(join(repo.root, "logs")).length, 1);
    appendLine(path, "c".repeat(40), 50);
    const files = readdirSync(join(repo.root, "logs")).sort();
    assert.deepEqual(files, ["log.jsonl", "log.jsonl.1"]);
    assert.equal(readFileSync(path, "utf8"), `${"c".repeat(40)}\n`);
    assert.equal(readFileSync(`${path}.1`, "utf8"), `${"a".repeat(40)}\n${"b".repeat(40)}\n`);
    appendLine(path, "d".repeat(40), 50);
    appendLine(path, "e".repeat(40), 50);
    assert.equal(readFileSync(`${path}.1`, "utf8"), `${"c".repeat(40)}\n${"d".repeat(40)}\n`);
    assert.equal(readdirSync(join(repo.root, "logs")).length, 2);
  }),
);

test(
  "updateSession creates the record with defaults and merges later updates",
  withRepo(async (repo) => {
    const ctx = repo.ctx();
    assert.equal(readSession(ctx), null);
    await updateSession(ctx, (session) => {
      session.task = "AAM-01";
      session.status = "running";
      session.completed.push("step-1");
    });
    const created = readSession(ctx);
    assert.equal(created.version, 1);
    assert.equal(created.task, "AAM-01");
    assert.equal(created.status, "running");
    assert.deepEqual(created.completed, ["step-1"]);
    assert.deepEqual(created.pending, []);
    assert.equal(created.updatedAt, NOW);
    await updateSession(repo.ctx({}, NOW + 5000), (session) => {
      session.completed.push("step-2");
    });
    const updated = readSession(ctx);
    assert.deepEqual(updated.completed, ["step-1", "step-2"]);
    assert.equal(updated.task, "AAM-01");
    assert.equal(updated.updatedAt, NOW + 5000);
  }),
);

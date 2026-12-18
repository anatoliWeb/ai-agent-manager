import { after, describe, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import {
  ADAPTERS,
  resolveAdapter,
  supportedRanges,
  unsupportedDetail,
} from "../../scripts/ai/lib/adapter/index.mjs";
import { resolveSettings } from "../../scripts/ai/lib/context.mjs";
import { runCli } from "../../scripts/ai/lib/cli/index.mjs";
import { checkVersionGate, judgeVersion } from "../../scripts/ai/lib/doctor.mjs";
import { makeRepo } from "./helpers.mjs";

const repos = [];
after(() => repos.forEach((repo) => repo.cleanup()));

const parse = (raw) => {
  const [major, minor, patch] = raw.split(".").map(Number);
  return { raw, major, minor, patch };
};

const V1 = parse("1.18.3");
const V2_DESKTOP = parse("2.5.1");

describe("no adapter for OpenCode 2.x (measured on 2.5.1)", () => {
  test("only the 1.x adapter exists", () => {
    assert.deepEqual(supportedRanges(), ["1.x"]);
    assert.equal(ADAPTERS.length, 1);
  });

  test("the refusal for 2.5.1 names the version, the range and the measured reasons", () => {
    const picked = resolveAdapter({ version: V2_DESKTOP });
    assert.equal(picked.ok, false);
    assert.match(picked.reason, /^OpenCode 2\.5\.1 has no adapter \(supported: 1\.x\)/);
    assert.match(picked.reason, /under \/api/);
    assert.match(picked.reason, /no --agent flag/);
    assert.match(picked.reason, /Do not upgrade or downgrade OpenCode/);
  });

  test("a generation that was not measured gets the generic refusal only", () => {
    const picked = resolveAdapter({ version: parse("3.0.0") });
    assert.equal(picked.ok, false);
    assert.equal(unsupportedDetail(parse("3.0.0")), "");
    assert.doesNotMatch(picked.reason, /\(OpenCode/);
  });

  test("an unknown adapter override has no generation detail", () => {
    const picked = resolveAdapter({ version: V2_DESKTOP, override: "opencode-v2" });
    assert.equal(picked.ok, false);
    assert.match(picked.reason, /^adapter "opencode-v2" has no adapter/);
    assert.doesNotMatch(picked.reason, /under \/api/);
  });
});

describe("doctor and the version gate for 2.x", () => {
  function setup(env = {}) {
    const repo = makeRepo();
    repos.push(repo);
    return { repo, ctx: repo.ctx(env) };
  }
  const deps = (found) => ({
    resolveLauncher: () => ({ ok: true, mode: "native", source: "opencode", command: "opencode" }),
    version: () => found,
  });

  test("the verdict on 2.5.1 says outside, names the range and says there is no adapter", () => {
    const { ctx } = setup();
    const { settings } = resolveSettings(ctx);
    const verdict = judgeVersion(settings, V2_DESKTOP);
    assert.equal(verdict.level, "outside");
    assert.match(verdict.message, /2\.5\.1 is outside the tested range \(1\.x up to 1\.18\)/);
    assert.match(verdict.message, /no adapter for this generation/);
    assert.equal(judgeVersion(settings, V1).level, "ok");
  });

  test("the gate refuses 2.5.1 and force turns the refusal into a warning", () => {
    const { ctx } = setup();
    const refused = checkVersionGate(ctx, { deps: deps(V2_DESKTOP) });
    assert.equal(refused.ok, false);
    assert.match(refused.message, /refusing to write version-specific keys \(use --force/);
    const forced = checkVersionGate(ctx, { force: true, deps: deps(V2_DESKTOP) });
    assert.equal(forced.ok, true);
    assert.equal(forced.warnings.length, 1);
  });

  test("the gate accepts 1.18.3 and remembers the detected version for a day", () => {
    const { ctx } = setup();
    assert.equal(checkVersionGate(ctx, { deps: deps(V1) }).ok, true);
    const cacheOnly = { ...deps(null), version: () => assert.fail("the cache was not used") };
    assert.equal(checkVersionGate(ctx, { live: false, deps: cacheOnly }).ok, true);
  });

  test("apply refuses 2.5.1 with the exact message and writes nothing", async () => {
    const { repo } = setup();
    const lines = [];
    const io = { out: (l) => lines.push(l), err: (l) => lines.push(l) };
    const code = await runCli(["--root", repo.root, "apply"], {
      io,
      env: { ...process.env, AI_AGENT_MODE: "" },
      deps: { ...deps(V2_DESKTOP), io },
    });
    assert.equal(code, 2);
    assert.ok(
      lines.some((l) => /2\.5\.1 is outside the tested range \(1\.x up to 1\.18\)/.test(l)),
    );
    assert.equal(existsSync(join(repo.root, ".opencode", "opencode.jsonc")), false);
    assert.equal(existsSync(join(repo.root, "opencode.jsonc")), false);
  });

  test("a lite run refuses 2.5.1 before any configuration is written, even without a cache", async () => {
    const { repo } = setup();
    const calls = [];
    const lines = [];
    const io = { out: (l) => lines.push(l), err: (l) => lines.push(l) };
    const supervisor = {
      interactiveRun: async () => {
        calls.push("interactive");
        return 0;
      },
    };
    const code = await runCli(["--root", repo.root, "run"], {
      io,
      env: { ...process.env, AI_AGENT_MODE: "" },
      deps: { ...deps(V2_DESKTOP), io, loadSupervisor: async () => supervisor },
    });
    assert.equal(code, 2);
    assert.deepEqual(calls, []);
    assert.ok(lines.some((l) => /outside the tested range/.test(l)));
    assert.equal(existsSync(join(repo.root, ".opencode", "opencode.jsonc")), false);
  });

  test("a lite run on 1.18.3 passes the gate and reaches the interactive session", async () => {
    const { repo } = setup();
    const calls = [];
    const io = { out: () => {}, err: () => {} };
    const supervisor = {
      interactiveRun: async (_ctx, opts) => {
        calls.push(opts.role ?? null);
        return 0;
      },
    };
    const code = await runCli(["--root", repo.root, "run"], {
      io,
      env: { ...process.env, AI_AGENT_MODE: "" },
      deps: { ...deps(V1), io, loadSupervisor: async () => supervisor },
    });
    assert.equal(code, 0);
    assert.equal(calls.length, 1);
  });
});

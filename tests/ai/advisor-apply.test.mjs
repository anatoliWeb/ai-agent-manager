import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import {
  applyProposal,
  getProposal,
  listProposals,
  previewProposal,
  rejectProposal,
  rollbackProposal,
  runAdvisor,
} from "../../scripts/ai/lib/advisor/index.mjs";
import { computeResolution } from "../../scripts/ai/lib/apply.mjs";
import { runCli } from "../../scripts/ai/lib/cli/index.mjs";
import { assignRole } from "../../scripts/ai/lib/cli/config.mjs";
import { setOverride } from "../../scripts/ai/lib/config-store.mjs";
import { setLocal } from "../../scripts/ai/lib/context.mjs";
import { registerAgent } from "../../scripts/ai/lib/slots.mjs";
import { updateSession } from "../../scripts/ai/lib/state.mjs";
import { NOW, editJson } from "./helpers.mjs";
import { answerWith, makeAdvisorRepo, makeDeps, readLocal } from "./advisor-helpers.mjs";

const repos = [];
after(() => repos.forEach((repo) => repo.cleanup()));

function setup(options) {
  const s = makeAdvisorRepo(options);
  repos.push(s);
  s.deps = makeDeps(s).deps;
  return s;
}

const CHANGE = {
  type: "assign-role",
  role: "developer",
  to: "gpt-standard",
  reason: "fewer tokens at the same success rate",
  expected: "about 20% fewer tokens",
};

async function propose(s, changes = [CHANGE], ctx = s.ctx()) {
  const { deps } = makeDeps(s, { runModel: answerWith(changes) });
  const result = await runAdvisor(ctx, { action: "recommend", model: s.advisorModel }, deps);
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.ok(result.proposal, "the model answer produced no proposal");
  return result.proposal;
}

const aliasOf = (s, role = "developer") =>
  computeResolution(s.ctx(), {}).resolution.roles[role].alias;
const localPath = (s) => join(s.root, ".opencode", "local.json");
const backupsOf = (s) => {
  const dir = join(s.root, ".opencode", "runtime", "backups");
  return existsSync(dir) ? readdirSync(dir).filter((name) => name.startsWith("advisor-")) : [];
};
const apply = (s, id, options = { confirm: true }, deps = s.deps) =>
  applyProposal(s.ctx(), id, options, deps);

describe("proposal store", () => {
  test("lists newest first and reports damaged files without failing", async () => {
    const s = setup();
    const first = await propose(s, [CHANGE], s.repo.ctx({}, NOW));
    const second = await propose(
      s,
      [{ ...CHANGE, role: "qa", to: "claude-standard" }],
      s.repo.ctx({}, NOW + 5000),
    );
    const dir = join(s.root, ".opencode", "runtime", "advisor", "proposals");
    writeFileSync(join(dir, "adv-20260101T000000Z-abcd.json"), "{ not json");
    writeFileSync(
      join(dir, "adv-20260102T000000Z-abcd.json"),
      JSON.stringify({ id: "adv-20260102T000000Z-abcd", status: "weird" }),
    );
    writeFileSync(join(dir, "notes.json"), "{}");
    const listed = listProposals(s.ctx());
    assert.equal(listed.ok, true);
    assert.deepEqual(
      listed.proposals.map((item) => item.id),
      [second.id, first.id],
    );
    assert.equal(listed.proposals[0].changes, 1);
    assert.deepEqual(listed.damaged.map((item) => item.file).sort(), [
      "adv-20260101T000000Z-abcd.json",
      "adv-20260102T000000Z-abcd.json",
      "notes.json",
    ]);
    assert.doesNotMatch(JSON.stringify(listed.damaged), /[A-Za-z]:\\|\/tmp\//);
  });

  test("a damaged proposal is reported by show, preview and apply, never crashed on", async () => {
    const s = setup();
    const id = "adv-20260101T000000Z-abcd";
    const dir = join(s.root, ".opencode", "runtime", "advisor", "proposals");
    await propose(s);
    writeFileSync(join(dir, `${id}.json`), "{ not json");
    assert.equal(getProposal(s.ctx(), id).code, "invalid-proposal");
    assert.equal((await previewProposal(s.ctx(), id, s.deps)).code, "invalid-proposal");
    assert.equal((await apply(s, id)).code, "invalid-proposal");
    assert.equal((await rollbackProposal(s.ctx(), id, { confirm: true })).code, "invalid-proposal");
    writeFileSync(
      join(dir, `${id}.json`),
      JSON.stringify({
        id,
        createdAt: "2026-01-01T00:00:00.000Z",
        source: "ai",
        model: "vendor/m",
        summary: "x",
        status: "pending",
        changes: [{ type: "run-command", role: "developer", from: null, to: "a;b", reason: "" }],
      }),
    );
    const bad = getProposal(s.ctx(), id);
    assert.equal(bad.code, "invalid-proposal");
    assert.ok(bad.errors.length >= 2);
    assert.equal(readLocal(s.root).roleOverrides, undefined);
  });

  test("an unknown or malformed id is refused without touching the disk", async () => {
    const s = setup();
    assert.equal(getProposal(s.ctx(), "../../local").code, "invalid-id");
    assert.equal(getProposal(s.ctx(), "adv-20260101T000000Z-abcd").code, "not-found");
    assert.equal((await apply(s, "..\\x")).code, "invalid-id");
  });

  test("show returns the stored proposal", async () => {
    const s = setup();
    const proposal = await propose(s);
    const shown = getProposal(s.ctx(), proposal.id);
    assert.equal(shown.ok, true);
    assert.deepEqual(shown.proposal, proposal);
    assert.match(proposal.id, /^adv-\d{8}T\d{6}Z-[0-9a-f]{4}$/);
  });

  test("reject marks it once and blocks applying", async () => {
    const s = setup();
    const proposal = await propose(s);
    assert.deepEqual(await rejectProposal(s.ctx(), proposal.id), {
      ok: true,
      id: proposal.id,
      status: "rejected",
    });
    assert.equal(getProposal(s.ctx(), proposal.id).proposal.status, "rejected");
    assert.equal((await rejectProposal(s.ctx(), proposal.id)).code, "not-pending");
    assert.equal((await apply(s, proposal.id)).code, "not-pending");
    assert.equal(aliasOf(s), "claude-standard");
  });
});

describe("preview", () => {
  test("shows old and new values, the model's own expectation marked as such, and the affected launches", async () => {
    const s = setup();
    const proposal = await propose(s);
    const preview = await previewProposal(s.ctx(), proposal.id, s.deps);
    assert.equal(preview.ok, true);
    assert.equal(preview.canApply, true);
    assert.equal(preview.verified, true);
    const [change] = preview.changes;
    assert.equal(change.role, "developer");
    assert.equal(change.from.alias, "claude-standard");
    assert.equal(change.to.alias, "gpt-standard");
    assert.match(change.from.model, /\/claude-sonnet/);
    assert.deepEqual(change.expected, { source: "model", text: "about 20% fewer tokens" });
    assert.deepEqual(preview.affects, ["developer"]);
    assert.equal(preview.scope, "new-launches");
  });

  test("lists what blocks an apply", async () => {
    const s = setup();
    const proposal = await propose(s);
    s.known.delete(
      `${s.registry.providers.providers.gpt.opencode}/${s.registry.models.aliases["gpt-standard"].model}`,
    );
    const preview = await previewProposal(s.ctx(), proposal.id, s.deps);
    assert.equal(preview.canApply, false);
    assert.deepEqual(
      preview.problems.map((item) => item.problem),
      ["model-unlisted"],
    );
  });
});

describe("apply", () => {
  test("refuses without confirmation, shows the preview and changes nothing", async () => {
    const s = setup();
    const proposal = await propose(s);
    const before = readFileSync(localPath(s), "utf8");
    const result = await apply(s, proposal.id, {});
    assert.equal(result.code, "needs-confirmation");
    assert.equal(result.preview.changes[0].to.alias, "gpt-standard");
    assert.equal(readFileSync(localPath(s), "utf8"), before);
    assert.equal(backupsOf(s).length, 0);
    assert.equal(aliasOf(s), "claude-standard");
  });

  test("applies through assign: local settings and the regenerated overlay", async () => {
    const s = setup();
    const proposal = await propose(s);
    const result = await apply(s, proposal.id);
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(result.status, "applied");
    assert.equal(result.runningSessionsKeepModel, false);
    assert.deepEqual(readLocal(s.root).roleOverrides, { developer: "gpt-standard" });
    assert.equal(aliasOf(s), "gpt-standard");
    const overlay = readFileSync(join(s.root, ".opencode", "opencode.jsonc"), "utf8");
    assert.ok(
      overlay.includes(
        `${s.registry.providers.providers.gpt.opencode}/${s.registry.models.aliases["gpt-standard"].model}`,
      ),
    );
    const stored = getProposal(s.ctx(), proposal.id).proposal;
    assert.equal(stored.status, "applied");
    assert.deepEqual(stored.applied.changes, [
      {
        role: "developer",
        from: "claude-standard",
        to: "gpt-standard",
        before: null,
        after: "gpt-standard",
      },
    ]);
    assert.equal((await apply(s, proposal.id)).code, "already-applied");
  });

  test("backs up local.json byte for byte with a journal", async () => {
    const s = setup();
    const proposal = await propose(s);
    const before = readFileSync(localPath(s), "utf8");
    const result = await apply(s, proposal.id);
    assert.match(result.backup, /^\.opencode\/runtime\/backups\/advisor-\d{8}T\d{6}Z$/);
    const dir = join(s.root, ...result.backup.split("/"));
    assert.equal(readFileSync(join(dir, "local.json"), "utf8"), before);
    const journal = JSON.parse(readFileSync(join(dir, "journal.json"), "utf8"));
    assert.equal(journal.kind, "apply");
    assert.equal(journal.proposal, proposal.id);
    assert.equal(journal.localJson, "local.json");
    assert.deepEqual(journal.roles, ["developer"]);
  });

  test("records that local.json was absent", async () => {
    const s = setup({ enable: false, env: { AI_ADVISOR_ENABLED: "1" } });
    s.deps = makeDeps(s).deps;
    assert.equal(existsSync(localPath(s)), false);
    const proposal = await propose(s);
    const result = await apply(s, proposal.id);
    assert.equal(result.ok, true, JSON.stringify(result));
    const dir = join(s.root, ...result.backup.split("/"));
    assert.equal(existsSync(join(dir, "local.json")), false);
    assert.equal(JSON.parse(readFileSync(join(dir, "journal.json"), "utf8")).localJson, null);
  });

  test("keeps only the last five advisor backups", async () => {
    const s = setup();
    for (let i = 0; i < 4; i += 1) {
      const proposal = await propose(s);
      assert.equal((await apply(s, proposal.id)).ok, true);
      assert.equal(
        (await rollbackProposal(s.ctx(), proposal.id, { confirm: true }, s.deps)).ok,
        true,
      );
    }
    assert.equal(backupsOf(s).length, 5);
  });

  test("refuses a role that has another model than the proposal assumed", async () => {
    const s = setup();
    const proposal = await propose(s);
    assert.equal(
      (await assignRole(s.ctx(), { role: "developer", alias: "claude-economy", deps: s.deps }))
        .code,
      0,
    );
    const result = await apply(s, proposal.id);
    assert.equal(result.code, "stale-proposal");
    assert.equal(readLocal(s.root).roleOverrides.developer, "claude-economy");
  });

  test("refuses an alias that the profile stopped allowing", async () => {
    const s = setup();
    editJson(s.root, ".opencode/profiles/gpt-only.json", (profile) => {
      profile.roles.qa = "gpt-standard";
    });
    const proposal = await propose(s, [{ ...CHANGE, role: "qa", to: "claude-standard" }]);
    setLocal(s.ctx(), { profile: "gpt-only" });
    const result = await apply(s, proposal.id);
    assert.equal(result.code, "model-not-allowed");
    const second = await propose(s, [{ ...CHANGE, role: "qa", to: "gpt-economy" }]);
    setLocal(s.ctx(), { disabledProviders: ["gpt"] });
    const blocked = await apply(s, second.id);
    assert.ok(blocked.code === "model-not-allowed", blocked.code);
  });

  test("refuses a model that OpenCode does not list or cannot be asked about", async () => {
    const s = setup();
    const proposal = await propose(s);
    const gone = new Set(s.known);
    gone.delete(
      `${s.registry.providers.providers.gpt.opencode}/${s.registry.models.aliases["gpt-standard"].model}`,
    );
    const unlisted = await apply(
      s,
      proposal.id,
      { confirm: true },
      { ...s.deps, listModels: () => gone },
    );
    assert.equal(unlisted.code, "model-unavailable");
    const silent = await apply(
      s,
      proposal.id,
      { confirm: true },
      { ...s.deps, listModels: () => null },
    );
    assert.equal(silent.code, "model-unavailable");
    assert.equal(aliasOf(s), "claude-standard");
  });

  test("refuses while an agent is active unless --allow-active is given", async () => {
    const s = setup();
    const proposal = await propose(s);
    await registerAgent(s.ctx(), { sessionId: "ses_active_1", agent: "developer", root: true });
    const refused = await apply(s, proposal.id);
    assert.equal(refused.code, "active-agents");
    assert.equal(refused.activity.agents, 1);
    assert.equal(aliasOf(s), "claude-standard");
    assert.equal(backupsOf(s).length, 0);
    const allowed = await apply(s, proposal.id, { confirm: true, allowActive: true });
    assert.equal(allowed.ok, true);
    assert.equal(allowed.runningSessionsKeepModel, true);
    assert.equal(aliasOf(s), "gpt-standard");
  });

  test("refuses while a supervised session runs", async () => {
    const s = setup();
    const proposal = await propose(s);
    await updateSession(s.ctx(), (session) => {
      session.status = "running";
      session.pid = process.pid;
    });
    assert.equal((await apply(s, proposal.id)).code, "active-agents");
    await updateSession(s.ctx(), (session) => {
      session.status = "done";
    });
    assert.equal((await apply(s, proposal.id)).ok, true);
  });

  test("confirmation is checked before the active-agent refusal", async () => {
    const s = setup();
    const proposal = await propose(s);
    await registerAgent(s.ctx(), { sessionId: "ses_active_2", agent: "qa", root: true });
    assert.equal((await apply(s, proposal.id, {})).code, "needs-confirmation");
  });

  test("restores the backup when the registry validation fails after the change", async () => {
    const s = setup();
    const proposal = await propose(s);
    const before = readFileSync(localPath(s), "utf8");
    const result = await apply(
      s,
      proposal.id,
      { confirm: true },
      {
        ...s.deps,
        validateRegistry: () => ({ errors: ["registry is broken"], warnings: [] }),
      },
    );
    assert.equal(result.code, "validation-failed");
    assert.deepEqual(result.errors, ["registry is broken"]);
    assert.equal(result.restore.restored, true);
    assert.equal(readFileSync(localPath(s), "utf8"), before);
    assert.equal(aliasOf(s), "claude-standard");
    assert.equal(getProposal(s.ctx(), proposal.id).proposal.status, "pending");
    assert.equal(backupsOf(s).length, 1);
  });

  test("restores the backup when assign itself fails", async () => {
    const s = setup();
    const proposal = await propose(s);
    const before = readFileSync(localPath(s), "utf8");
    const file = join(s.root, ".opencode", "agents", "developer.md");
    const text = readFileSync(file, "utf8");
    writeFileSync(file, text.replace(/^---\r?\n/, "---\nmodel: some/model\n"));
    const result = await apply(s, proposal.id);
    assert.equal(result.code, "validation-failed");
    assert.ok(result.errors.some((error) => /role file must not contain model/.test(error)));
    assert.equal(readFileSync(localPath(s), "utf8"), before);
    assert.equal(getProposal(s.ctx(), proposal.id).proposal.status, "pending");
  });

  test("removes local.json again when it did not exist before a failed apply", async () => {
    const s = setup({ enable: false, env: { AI_ADVISOR_ENABLED: "1" } });
    s.deps = makeDeps(s).deps;
    const proposal = await propose(s);
    const result = await apply(
      s,
      proposal.id,
      { confirm: true },
      {
        ...s.deps,
        validateRegistry: () => ({ errors: ["broken"], warnings: [] }),
      },
    );
    assert.equal(result.code, "validation-failed");
    assert.equal(existsSync(localPath(s)), false);
  });

  test("applies several changes as one unit", async () => {
    const s = setup();
    const proposal = await propose(s, [CHANGE, { ...CHANGE, role: "qa", to: "claude-standard" }]);
    const result = await apply(s, proposal.id);
    assert.equal(result.ok, true);
    assert.deepEqual(readLocal(s.root).roleOverrides, {
      developer: "gpt-standard",
      qa: "claude-standard",
    });
  });
});

describe("rollback", () => {
  test("restores the exact previous values and keeps unrelated edits", async () => {
    const s = setup();
    assert.equal(
      (await assignRole(s.ctx(), { role: "developer", alias: "claude-economy", deps: s.deps }))
        .code,
      0,
    );
    const proposal = await propose(s, [{ ...CHANGE, to: "gpt-standard" }]);
    assert.equal(proposal.changes[0].from, "claude-economy");
    assert.equal((await apply(s, proposal.id)).ok, true);
    assert.equal(
      (await assignRole(s.ctx(), { role: "qa", alias: "claude-standard", deps: s.deps })).code,
      0,
    );
    setLocal(s.ctx(), { maxRetries: 4 });
    const result = await rollbackProposal(s.ctx(), proposal.id, { confirm: true }, s.deps);
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.deepEqual(result.restored, [{ role: "developer", to: "claude-economy" }]);
    const local = readLocal(s.root);
    assert.deepEqual(local.roleOverrides, { developer: "claude-economy", qa: "claude-standard" });
    assert.equal(local.maxRetries, 4);
    assert.equal(aliasOf(s), "claude-economy");
    assert.equal(getProposal(s.ctx(), proposal.id).proposal.status, "rolled-back");
  });

  test("removes the manual assignment when there was none before", async () => {
    const s = setup();
    const proposal = await propose(s);
    await apply(s, proposal.id);
    const result = await rollbackProposal(s.ctx(), proposal.id, { confirm: true }, s.deps);
    assert.deepEqual(result.restored, [{ role: "developer", to: null }]);
    assert.deepEqual(readLocal(s.root).roleOverrides, {});
    assert.equal(aliasOf(s), "claude-standard");
    const overlay = readFileSync(join(s.root, ".opencode", "opencode.jsonc"), "utf8");
    assert.ok(
      overlay.includes(
        `${s.registry.providers.providers.claude.opencode}/${s.registry.models.aliases["claude-standard"].model}`,
      ),
    );
  });

  test("needs confirmation and shows what it would restore", async () => {
    const s = setup();
    const proposal = await propose(s);
    await apply(s, proposal.id);
    const result = await rollbackProposal(s.ctx(), proposal.id, {}, s.deps);
    assert.equal(result.code, "needs-confirmation");
    assert.deepEqual(result.preview.changes, [
      { role: "developer", current: "gpt-standard", restore: null },
    ]);
    assert.equal(aliasOf(s), "gpt-standard");
  });

  test("is refused after a later change of the role, and changes nothing", async () => {
    const s = setup();
    const proposal = await propose(s);
    await apply(s, proposal.id);
    await assignRole(s.ctx(), { role: "developer", alias: "claude-economy", deps: s.deps });
    const before = readFileSync(localPath(s), "utf8");
    const result = await rollbackProposal(s.ctx(), proposal.id, { confirm: true }, s.deps);
    assert.equal(result.code, "role-changed");
    assert.deepEqual(result.changed, [
      { role: "developer", expected: "gpt-standard", current: "claude-economy" },
    ]);
    assert.equal(readFileSync(localPath(s), "utf8"), before);
    assert.equal(getProposal(s.ctx(), proposal.id).proposal.status, "applied");
  });

  test("is refused after the assignment was cleared by hand", async () => {
    const s = setup();
    const proposal = await propose(s);
    await apply(s, proposal.id);
    await assignRole(s.ctx(), { clear: true, deps: s.deps });
    const result = await rollbackProposal(s.ctx(), proposal.id, { confirm: true }, s.deps);
    assert.equal(result.code, "role-changed");
  });

  test("works when the role was set again to the same value", async () => {
    const s = setup();
    const proposal = await propose(s);
    await apply(s, proposal.id);
    await assignRole(s.ctx(), { role: "developer", alias: "gpt-standard", deps: s.deps });
    assert.equal(
      (await rollbackProposal(s.ctx(), proposal.id, { confirm: true }, s.deps)).ok,
      true,
    );
  });

  test("never runs twice and never for a proposal that was not applied", async () => {
    const s = setup();
    const proposal = await propose(s);
    assert.equal(
      (await rollbackProposal(s.ctx(), proposal.id, { confirm: true }, s.deps)).code,
      "not-applied",
    );
    await apply(s, proposal.id);
    assert.equal(
      (await rollbackProposal(s.ctx(), proposal.id, { confirm: true }, s.deps)).ok,
      true,
    );
    assert.equal(
      (await rollbackProposal(s.ctx(), proposal.id, { confirm: true }, s.deps)).code,
      "already-rolled-back",
    );
    assert.equal((await apply(s, proposal.id)).code, "not-pending");
  });

  test("keeps the applied state when the rollback cannot be validated", async () => {
    const s = setup();
    const proposal = await propose(s);
    await apply(s, proposal.id);
    const before = readFileSync(localPath(s), "utf8");
    const result = await rollbackProposal(
      s.ctx(),
      proposal.id,
      { confirm: true },
      {
        ...s.deps,
        validateRegistry: () => ({ errors: ["broken"], warnings: [] }),
      },
    );
    assert.equal(result.code, "validation-failed");
    assert.equal(readFileSync(localPath(s), "utf8"), before);
    assert.equal(getProposal(s.ctx(), proposal.id).proposal.status, "applied");
  });
});

describe("command", () => {
  function cli(s, lang = "en") {
    const lines = [];
    const io = { out: (line) => lines.push(line), err: (line) => lines.push(line) };
    const run = (args, env = {}) =>
      runCli(["--root", s.root, ...args], { io, env: { AI_LANG: lang, ...env }, deps: s.deps });
    return { lines, run, text: () => lines.join("\n") };
  }

  test("runs the full cycle with the expected exit codes", async () => {
    const s = setup();
    const c = cli(s);
    assert.equal(await c.run(["advisor", "propose"]), 0);
    const id = /(adv-\d{8}T\d{6}Z-[0-9a-f]{4})/.exec(c.text())[1];
    c.lines.length = 0;
    assert.equal(await c.run(["advisor", "list"]), 0);
    assert.match(c.text(), new RegExp(`${id}\\s+pending\\s+deterministic\\s+developer`));
    c.lines.length = 0;
    assert.equal(await c.run(["advisor", "show", id]), 0);
    assert.match(c.text(), /developer: claude-standard -> gpt-standard/);
    c.lines.length = 0;
    assert.equal(await c.run(["advisor", "preview", id]), 0);
    assert.match(
      c.text(),
      /expected \(from past statistics, not a guarantee\): success 8\.5 pp, tokens saved 21%/,
    );
    assert.match(
      c.text(),
      /Affects new launches of: developer\. Running sessions keep their model\./,
    );
    c.lines.length = 0;
    assert.equal(await c.run(["advisor", "apply", id]), 2);
    assert.match(c.text(), /Preview of .* \(pending\)/);
    assert.match(c.text(), /Review the preview and confirm with --yes/);
    assert.equal(aliasOf(s), "claude-standard");
    c.lines.length = 0;
    assert.equal(await c.run(["advisor", "apply", id, "--yes"]), 0);
    assert.match(c.text(), /Applied adv-/);
    assert.match(c.text(), /Backup: \.opencode\/runtime\/backups\/advisor-/);
    assert.equal(aliasOf(s), "gpt-standard");
    c.lines.length = 0;
    assert.equal(await c.run(["advisor", "rollback", id]), 2);
    assert.equal(aliasOf(s), "gpt-standard");
    assert.equal(await c.run(["advisor", "rollback", id, "--yes"]), 0);
    assert.equal(aliasOf(s), "claude-standard");
    assert.equal(await c.run(["advisor", "rollback", id, "--yes"]), 2);
  });

  test("an active agent gives exit 2 and --allow-active says that running sessions keep their model", async () => {
    const s = setup();
    const c = cli(s);
    await c.run(["advisor", "propose"]);
    const id = /(adv-\d{8}T\d{6}Z-[0-9a-f]{4})/.exec(c.text())[1];
    await registerAgent(s.repo.ctx({}, Date.now()), {
      sessionId: "ses_active_3",
      agent: "developer",
      root: true,
    });
    c.lines.length = 0;
    assert.equal(await c.run(["advisor", "apply", id, "--yes"]), 2);
    assert.match(c.text(), /Agents are running \(1 active slot\(s\)/);
    c.lines.length = 0;
    assert.equal(await c.run(["advisor", "apply", id, "--yes", "--allow-active"]), 0);
    assert.match(
      c.text(),
      /Running sessions keep their model; the change affects new launches only\./,
    );
  });

  test("failed validation exits with 1 after the automatic restore", async () => {
    const s = setup();
    s.deps = { ...s.deps, validateRegistry: () => ({ errors: ["broken"], warnings: [] }) };
    const c = cli(s);
    await c.run(["advisor", "propose"]);
    const id = /(adv-\d{8}T\d{6}Z-[0-9a-f]{4})/.exec(c.text())[1];
    c.lines.length = 0;
    assert.equal(await c.run(["advisor", "apply", id, "--yes"]), 1);
    assert.match(c.text(), /previous settings were restored/);
    assert.match(c.text(), /error: broken/);
  });

  test("speaks Ukrainian and prints JSON on request", async () => {
    const s = setup();
    const c = cli(s, "uk");
    await c.run(["advisor", "propose"]);
    const id = /(adv-\d{8}T\d{6}Z-[0-9a-f]{4})/.exec(c.text())[1];
    c.lines.length = 0;
    assert.equal(await c.run(["advisor", "apply", id]), 2);
    assert.match(
      c.text(),
      /Нічого не змінено\. Перегляньте попередній перегляд і підтвердьте через --yes\./,
    );
    assert.match(c.text(), /Стосується нових запусків ролей: developer\./);
    c.lines.length = 0;
    assert.equal(await c.run(["advisor", "list", "--json"]), 0);
    const data = JSON.parse(c.text());
    assert.equal(data.ok, true);
    assert.equal(data.proposals[0].id, id);
  });

  test("rejects missing and extra arguments", async () => {
    const s = setup();
    const c = cli(s);
    assert.equal(await c.run(["advisor", "apply"]), 2);
    assert.equal(await c.run(["advisor", "list", "adv-1"]), 2);
    assert.equal(await c.run(["advisor", "frobnicate"]), 2);
  });
});

describe("environment override", () => {
  test("apply refuses while AI_ROLE_OVERRIDES is set and names the variable", async () => {
    const s = setup();
    const proposal = await propose(s);
    const before = readFileSync(localPath(s), "utf8");
    const ctx = s.ctx({ AI_ROLE_OVERRIDES: "qa=claude-standard" });
    const result = await applyProposal(ctx, proposal.id, { confirm: true }, s.deps);
    assert.equal(result.code, "env-override");
    assert.equal(result.variable, "AI_ROLE_OVERRIDES");
    assert.match(result.error, /AI_ROLE_OVERRIDES/);
    assert.equal(readFileSync(localPath(s), "utf8"), before);
    assert.equal(backupsOf(s).length, 0);
    assert.equal(getProposal(s.ctx(), proposal.id).proposal.status, "pending");
    const preview = await previewProposal(ctx, proposal.id, s.deps);
    assert.equal(preview.envOverride, "AI_ROLE_OVERRIDES");
    assert.equal(preview.canApply, false);
  });

  test("an empty value does not count and AI_PROFILE is ignored", async () => {
    const s = setup();
    const proposal = await propose(s);
    const ctx = s.ctx({ AI_ROLE_OVERRIDES: "  ", AI_PROFILE: "hybrid" });
    const result = await applyProposal(ctx, proposal.id, { confirm: true }, s.deps);
    assert.equal(result.ok, true, JSON.stringify(result));
  });

  test("rollback is not blocked by it", async () => {
    const s = setup();
    const proposal = await propose(s);
    await apply(s, proposal.id);
    const ctx = s.ctx({ AI_ROLE_OVERRIDES: "qa=claude-standard" });
    const result = await rollbackProposal(ctx, proposal.id, { confirm: true }, s.deps);
    assert.equal(result.ok, true, JSON.stringify(result));
  });

  test("the command exits with 2 and prints the variable in both languages", async () => {
    const s = setup();
    const proposal = await propose(s);
    for (const [lang, pattern] of [
      ["en", /AI_ROLE_OVERRIDES is set in the environment and overrides role assignments/],
      ["uk", /AI_ROLE_OVERRIDES задано в середовищі/],
    ]) {
      const lines = [];
      const io = { out: (line) => lines.push(line), err: (line) => lines.push(line) };
      const code = await runCli(["--root", s.root, "advisor", "apply", proposal.id, "--yes"], {
        io,
        env: { AI_LANG: lang, AI_ROLE_OVERRIDES: "qa=claude-standard" },
        deps: s.deps,
      });
      assert.equal(code, 2);
      assert.ok(
        lines.some((line) => pattern.test(line)),
        lines.join("\n"),
      );
    }
  });
});

describe("failures while applying and rolling back", () => {
  const throwing =
    (message = "boom") =>
    async () => {
      throw new Error(message);
    };

  test("an exception in assign restores the settings and leaves the proposal pending", async () => {
    const s = setup();
    const proposal = await propose(s);
    const before = readFileSync(localPath(s), "utf8");
    const result = await apply(
      s,
      proposal.id,
      { confirm: true },
      {
        ...s.deps,
        assignRole: throwing(
          "failed at C:\\Users\\someone\\private\\file.json and /home/someone/x",
        ),
      },
    );
    assert.equal(result.ok, false);
    assert.equal(result.code, "apply-failed");
    assert.equal(result.restore.restored, true);
    assert.match(result.detail, /^failed at \[path\] and \[path\]$/);
    assert.equal(readFileSync(localPath(s), "utf8"), before);
    assert.equal(aliasOf(s), "claude-standard");
    assert.equal(getProposal(s.ctx(), proposal.id).proposal.status, "pending");
  });

  test("an exception after the first of two changes undoes the first", async () => {
    const s = setup();
    const proposal = await propose(s, [CHANGE, { ...CHANGE, role: "qa", to: "claude-standard" }]);
    const before = readFileSync(localPath(s), "utf8");
    let calls = 0;
    const result = await apply(
      s,
      proposal.id,
      { confirm: true },
      {
        ...s.deps,
        assignRole: async (ctx, options) => {
          calls += 1;
          if (calls === 2) throw new Error("second step failed");
          return assignRole(ctx, options);
        },
      },
    );
    assert.equal(result.code, "apply-failed");
    assert.equal(calls, 2);
    assert.equal(readFileSync(localPath(s), "utf8"), before);
    assert.equal(aliasOf(s), "claude-standard");
    assert.equal(aliasOf(s, "qa"), "gpt-standard");
  });

  test("an exception in the registry validation is handled the same way", async () => {
    const s = setup();
    const proposal = await propose(s);
    const before = readFileSync(localPath(s), "utf8");
    const result = await apply(
      s,
      proposal.id,
      { confirm: true },
      {
        ...s.deps,
        validateRegistry: () => {
          throw new Error("registry exploded");
        },
      },
    );
    assert.equal(result.code, "apply-failed");
    assert.equal(result.detail, "registry exploded");
    assert.equal(readFileSync(localPath(s), "utf8"), before);
    assert.equal(getProposal(s.ctx(), proposal.id).proposal.status, "pending");
  });

  test("an exception in rollback keeps the proposal applied and the settings as they were", async () => {
    const s = setup();
    const proposal = await propose(s);
    await apply(s, proposal.id);
    const before = readFileSync(localPath(s), "utf8");
    const result = await rollbackProposal(
      s.ctx(),
      proposal.id,
      { confirm: true },
      {
        ...s.deps,
        assignRole: throwing(),
      },
    );
    assert.equal(result.code, "apply-failed");
    assert.equal(readFileSync(localPath(s), "utf8"), before);
    assert.equal(aliasOf(s), "gpt-standard");
    assert.equal(getProposal(s.ctx(), proposal.id).proposal.status, "applied");
  });

  test("a backup that cannot be written changes nothing", async () => {
    const s = setup();
    const proposal = await propose(s);
    const before = readFileSync(localPath(s), "utf8");
    writeFileSync(join(s.root, ".opencode", "runtime", "backups"), "a file, not a folder");
    const result = await apply(s, proposal.id);
    assert.equal(result.code, "apply-failed");
    assert.equal(readFileSync(localPath(s), "utf8"), before);
    assert.equal(getProposal(s.ctx(), proposal.id).proposal.status, "pending");
  });

  test("the command exits with 1 after an exception", async () => {
    const s = setup();
    const proposal = await propose(s);
    const lines = [];
    const io = { out: (line) => lines.push(line), err: (line) => lines.push(line) };
    const code = await runCli(["--root", s.root, "advisor", "apply", proposal.id, "--yes"], {
      io,
      env: { AI_LANG: "en" },
      deps: { ...s.deps, assignRole: throwing("kaboom") },
    });
    assert.equal(code, 1);
    assert.ok(
      lines.some((line) =>
        /The change failed and the previous settings were kept \(kaboom\)/.test(line),
      ),
    );
  });
});

describe("restoring only what the advisor changed", () => {
  test("an unrelated edit made during the apply survives the automatic restore", async () => {
    const s = setup();
    const proposal = await propose(s);
    const result = await apply(
      s,
      proposal.id,
      { confirm: true },
      {
        ...s.deps,
        validateRegistry: (ctx) => {
          setLocal(ctx, { maxRetries: 9 });
          return { errors: ["registry is broken"], warnings: [] };
        },
      },
    );
    assert.equal(result.code, "validation-failed");
    const local = readLocal(s.root);
    assert.equal(local.maxRetries, 9);
    assert.equal(local.roleOverrides, undefined);
    assert.deepEqual(local.overrides, { advisor: { enabled: true } });
    assert.equal(aliasOf(s), "claude-standard");
  });

  test("another role assigned during the apply keeps its value, the advisor's role is restored", async () => {
    const s = setup();
    assert.equal(
      (await assignRole(s.ctx(), { role: "developer", alias: "claude-economy", deps: s.deps }))
        .code,
      0,
    );
    const proposal = await propose(s);
    const result = await apply(
      s,
      proposal.id,
      { confirm: true },
      {
        ...s.deps,
        validateRegistry: () => {
          const local = readLocal(s.root);
          setLocal(s.ctx(), { roleOverrides: { ...local.roleOverrides, qa: "claude-standard" } });
          return { errors: ["broken"], warnings: [] };
        },
      },
    );
    assert.equal(result.code, "validation-failed");
    assert.deepEqual(readLocal(s.root).roleOverrides, {
      developer: "claude-economy",
      qa: "claude-standard",
    });
  });

  test("when local.json did not exist, an unrelated key written meanwhile keeps the file", async () => {
    const s = setup({ enable: false, env: { AI_ADVISOR_ENABLED: "1" } });
    s.deps = makeDeps(s).deps;
    const proposal = await propose(s);
    const result = await apply(
      s,
      proposal.id,
      { confirm: true },
      {
        ...s.deps,
        validateRegistry: (ctx) => {
          setLocal(ctx, { maxRetries: 3 });
          return { errors: ["broken"], warnings: [] };
        },
      },
    );
    assert.equal(result.code, "validation-failed");
    assert.deepEqual(readLocal(s.root), { maxRetries: 3 });
  });

  test("a failed rollback restores only the rolled-back roles", async () => {
    const s = setup();
    const proposal = await propose(s);
    await apply(s, proposal.id);
    const result = await rollbackProposal(
      s.ctx(),
      proposal.id,
      { confirm: true },
      {
        ...s.deps,
        validateRegistry: (ctx) => {
          setLocal(ctx, { maxRetries: 8 });
          return { errors: ["broken"], warnings: [] };
        },
      },
    );
    assert.equal(result.code, "validation-failed");
    const local = readLocal(s.root);
    assert.equal(local.maxRetries, 8);
    assert.deepEqual(local.roleOverrides, { developer: "gpt-standard" });
    assert.equal(getProposal(s.ctx(), proposal.id).proposal.status, "applied");
  });
});

describe("undo and reading while the advisor is off", () => {
  test("list, show, reject and rollback work; apply and preview still need the switch", async () => {
    const s = setup();
    const applied = await propose(s);
    await apply(s, applied.id);
    const waiting = await propose(s, [{ ...CHANGE, role: "qa", to: "claude-standard" }]);
    const second = await propose(s, [{ ...CHANGE, role: "backend", to: "claude-standard" }]);
    setOverride(s.ctx(), "advisor.enabled", false);
    assert.equal(listProposals(s.ctx()).proposals.length, 3);
    assert.equal(getProposal(s.ctx(), applied.id).ok, true);
    assert.equal((await rejectProposal(s.ctx(), waiting.id)).ok, true);
    assert.equal((await apply(s, second.id)).code, "disabled");
    assert.equal((await previewProposal(s.ctx(), second.id, s.deps)).code, "disabled");
    const rolled = await rollbackProposal(s.ctx(), applied.id, { confirm: true }, s.deps);
    assert.equal(rolled.ok, true, JSON.stringify(rolled));
    assert.equal(aliasOf(s), "claude-standard");
  });

  test("an environment lock does not block undo but blocks apply", async () => {
    const s = setup();
    const proposal = await propose(s);
    await apply(s, proposal.id);
    const next = await propose(s, [{ ...CHANGE, role: "qa", to: "claude-standard" }]);
    const locked = s.ctx({ AI_ADVISOR_ENABLED: "0" });
    assert.equal((await applyProposal(locked, next.id, { confirm: true }, s.deps)).code, "locked");
    assert.equal(listProposals(locked).ok, true);
    assert.equal((await rollbackProposal(locked, proposal.id, { confirm: true }, s.deps)).ok, true);
    assert.equal((await rejectProposal(locked, next.id)).ok, true);
  });

  test("the command reads and undoes with exit 0 while the advisor is off", async () => {
    const s = setup();
    const proposal = await propose(s);
    await apply(s, proposal.id);
    setOverride(s.ctx(), "advisor.enabled", false);
    const lines = [];
    const io = { out: (line) => lines.push(line), err: (line) => lines.push(line) };
    const run = (args) =>
      runCli(["--root", s.root, ...args], { io, env: { AI_LANG: "en" }, deps: s.deps });
    assert.equal(await run(["advisor", "list"]), 0);
    assert.equal(await run(["advisor", "show", proposal.id]), 0);
    assert.equal(await run(["advisor", "rollback", proposal.id, "--yes"]), 0);
    assert.equal(await run(["advisor", "propose"]), 2);
    assert.equal(await run(["advisor", "apply", proposal.id, "--yes"]), 2);
  });
});

describe("names that every object has", () => {
  test("a stored proposal that targets such an alias cannot be applied", async () => {
    const s = setup();
    const proposal = await propose(s);
    for (const name of ["constructor", "__proto__", "toString"]) {
      const path = join(
        s.root,
        ".opencode",
        "runtime",
        "advisor",
        "proposals",
        `${proposal.id}.json`,
      );
      const stored = JSON.parse(readFileSync(path, "utf8"));
      stored.changes[0].to = name;
      writeFileSync(path, JSON.stringify(stored));
      const result = await apply(s, proposal.id);
      assert.equal(result.code, "invalid-proposal", name);
      assert.deepEqual(
        result.problems.map((item) => item.problem),
        ["unknown-alias"],
        name,
      );
    }
    assert.equal(readLocal(s.root).roleOverrides, undefined);
  });
});

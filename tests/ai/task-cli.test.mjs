import { after, describe, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { runCli } from "../../scripts/ai/lib/cli/index.mjs";
import { makeRepo } from "./helpers.mjs";
import { CURRENT, DEPS, ECONOMY, batch, pinAssignments, seed } from "./analytics-fixtures.mjs";

const repos = [];
after(() => repos.forEach((repo) => repo.cleanup()));

function setup(env = {}) {
  const repo = makeRepo();
  repos.push(repo);
  pinAssignments(repo);
  const out = [];
  const err = [];
  const io = { out: (line) => out.push(line), err: (line) => err.push(line) };
  const base = { ...process.env, AI_STATS: "", AI_ANALYTICS: "", AI_LANG: "en", ...env };
  const run = (command, ...args) =>
    runCli(["--root", repo.root, command, ...args], {
      io,
      env: base,
      deps: { io, ...DEPS },
    });
  const task = (...args) => run("task", ...args);
  const ctx = repo.ctx({}, Date.now());
  const records = () =>
    existsSync(ctx.paths.outcomes)
      ? readFileSync(ctx.paths.outcomes, "utf8")
          .split("\n")
          .filter(Boolean)
          .map((line) => JSON.parse(line))
      : [];
  return { repo, ctx, out, err, run, task, records };
}

const wait = () => new Promise((resolve) => setTimeout(resolve, 3));

describe("task begin, end and results", () => {
  test("begin writes the start record and the current task pointer", async () => {
    const s = setup();
    assert.equal(await s.task("begin", "T-1", "--type", "feature", "--openspec", "changes/x"), 0);
    const [record] = s.records();
    assert.equal(record.kind, "task-start");
    assert.equal(record.task, "T-1");
    assert.equal(record.type, "feature");
    assert.equal(record.openspec, "changes/x");
    assert.equal(record.source, "cli");
    const pointer = JSON.parse(readFileSync(s.ctx.paths.taskCurrent, "utf8"));
    assert.equal(pointer.task, "T-1");
    assert.equal(pointer.type, "feature");
    assert.match(s.out[0], /^task T-1 started; statistics records are tagged with it/);
  });

  test("a second begin replaces the current task and says so", async () => {
    const s = setup();
    await s.task("begin", "T-1");
    await wait();
    assert.equal(await s.task("begin", "T-2"), 0);
    assert.ok(s.out.includes("the previous current task T-1 was replaced"));
    assert.equal(JSON.parse(readFileSync(s.ctx.paths.taskCurrent, "utf8")).task, "T-2");
  });

  test("end clears the pointer without writing a result", async () => {
    const s = setup();
    await s.task("begin", "T-1");
    assert.equal(await s.task("end"), 0);
    assert.equal(existsSync(s.ctx.paths.taskCurrent), false);
    assert.equal(s.records().length, 1);
    assert.match(s.out.at(-1), /^task T-1 is no longer the current task/);
    assert.equal(await s.task("end"), 0);
    assert.equal(s.out.at(-1), "there is no current task");
  });

  test("end with another id refuses and keeps the pointer", async () => {
    const s = setup();
    await s.task("begin", "T-1");
    assert.equal(await s.task("end", "T-9"), 2);
    assert.equal(existsSync(s.ctx.paths.taskCurrent), true);
    assert.equal(await s.task("end", "T-1"), 0);
    assert.equal(existsSync(s.ctx.paths.taskCurrent), false);
  });

  test("a result command clears the pointer when it matches and keeps it otherwise", async () => {
    const s = setup();
    await s.task("begin", "T-1");
    await wait();
    await s.task("begin", "T-2");
    await wait();
    assert.equal(await s.task("accept", "T-1"), 0);
    assert.equal(JSON.parse(readFileSync(s.ctx.paths.taskCurrent, "utf8")).task, "T-2");
    await wait();
    assert.equal(await s.task("reject", "T-2", "--note", "wrong approach"), 0);
    assert.equal(existsSync(s.ctx.paths.taskCurrent), false);
    const results = s.records().filter((r) => r.kind === "task-result");
    assert.deepEqual(
      results.map((r) => [r.task, r.result, r.note]),
      [
        ["T-1", "accepted", undefined],
        ["T-2", "rejected", "wrong approach"],
      ],
    );
  });

  test("without an id a result command uses the current task", async () => {
    const s = setup();
    await s.task("begin", "T-1");
    await wait();
    assert.equal(await s.task("fail"), 0);
    assert.equal(s.records().at(-1).result, "failed");
    assert.equal(existsSync(s.ctx.paths.taskCurrent), false);
    assert.equal(await s.task("abandon"), 2);
    assert.match(s.out.at(-1), /^error: task abandon needs a task id or a current task/);
  });

  test("every result command records its own result", async () => {
    const s = setup();
    await s.task("begin", "T-1");
    for (const [command, result] of [
      ["accept", "accepted"],
      ["reject", "rejected"],
      ["fail", "failed"],
      ["abandon", "abandoned"],
    ]) {
      await wait();
      assert.equal(await s.task(command, "T-1"), 0);
      assert.equal(s.records().at(-1).result, result);
    }
  });

  test("a task without any record is refused and nothing is written for it", async () => {
    const s = setup();
    assert.equal(await s.task("accept", "ghost"), 2);
    assert.match(s.out.at(-1), /^error: task "ghost" has no records/);
    assert.equal(existsSync(s.ctx.paths.outcomes), false);
    assert.equal(await s.task("test", "ghost", "--passed"), 2);
    assert.equal(await s.task("review", "ghost", "--approved"), 2);
  });

  test("the id of a supervised run with statistics is known", async () => {
    const s = setup();
    seed(s.ctx, [{ id: "sup-1" }]);
    assert.equal(await s.task("accept", "sup-1"), 0);
    assert.equal(s.records().at(-1).task, "sup-1");
  });

  test("invalid ids are refused", async () => {
    const s = setup();
    assert.equal(await s.task("begin", "../etc"), 2);
    assert.match(s.out.at(-1), /^error: invalid task id "\.\.\/etc"/);
    assert.equal(await s.task("begin", "a b"), 2);
    assert.equal(existsSync(s.ctx.paths.outcomes), false);
  });

  test("an unknown action is refused", async () => {
    const s = setup();
    assert.equal(await s.task("finish", "T-1"), 2);
    assert.match(s.out.at(-1), /^error: unknown task action "finish"/);
    assert.equal(await runCli(["--root", s.repo.root, "task"], { io: { out() {}, err() {} } }), 2);
  });
});

describe("task test and review", () => {
  test("test needs exactly one of --passed and --failed", async () => {
    const s = setup();
    await s.task("begin", "T-1");
    assert.equal(await s.task("test", "T-1"), 2);
    assert.equal(await s.task("test", "T-1", "--passed", "--failed"), 2);
    assert.equal(await s.task("test", "T-1", "--passed", "--count", "abc"), 2);
    assert.equal(s.records().length, 1);
    await wait();
    assert.equal(await s.task("test", "T-1", "--failed", "--count", "12"), 0);
    await wait();
    assert.equal(await s.task("test", "T-1", "--passed"), 0);
    const tests = s.records().filter((r) => r.kind === "test");
    assert.deepEqual(
      tests.map((r) => [r.passed, r.count]),
      [
        [false, 12],
        [true, undefined],
      ],
    );
  });

  test("review needs exactly one verdict flag and takes the number of fixes", async () => {
    const s = setup();
    await s.task("begin", "T-1");
    assert.equal(await s.task("review", "T-1"), 2);
    assert.equal(await s.task("review", "T-1", "--approved", "--changes"), 2);
    assert.equal(await s.task("review", "T-1", "--changes", "--fixes", "-1"), 2);
    await wait();
    assert.equal(await s.task("review", "T-1", "--changes", "--fixes", "3"), 0);
    await wait();
    assert.equal(await s.task("review", "T-1", "--approved"), 0);
    const reviews = s.records().filter((r) => r.kind === "review");
    assert.deepEqual(
      reviews.map((r) => [r.verdict, r.fixes]),
      [
        ["changes_requested", 3],
        ["approved", undefined],
      ],
    );
  });
});

describe("task list and show", () => {
  test("list prints the tasks and --json returns them without internals", async () => {
    const s = setup();
    seed(s.ctx, [
      { id: "L-1", type: "feature", result: "accepted", tests: [true], ...CURRENT },
      { id: "L-2", ...ECONOMY },
    ]);
    assert.equal(await s.task("list"), 0);
    assert.match(
      s.out[0],
      /^task\s+type\s+status\s+agent\/model\s+tests ok\/fail\s+review ok\/changes$/,
    );
    assert.match(s.out[1], /^L-1\s+feature\s+accepted\s+backend\/gpt-6\.1-terra\s+1\/0\s+-$/);
    assert.match(s.out[2], /^L-2\s+-\s+open\s+backend\/gpt-5\.6-luna\s+-\s+-$/);
    s.out.length = 0;
    assert.equal(await s.run("--json", "task", "list"), 0);
    const data = JSON.parse(s.out.join("\n"));
    assert.equal(data.tasks.length, 2);
    assert.equal("records" in data.tasks[0], false);
    assert.equal(data.tasks[0].status, "accepted");
  });

  test("list of an empty ledger says so", async () => {
    const s = setup();
    assert.equal(await s.task("list"), 0);
    assert.deepEqual(s.out, ["no tasks in the retention period"]);
  });

  test("show prints the figures and the history of one task", async () => {
    const s = setup();
    seed(s.ctx, [
      {
        id: "S-1",
        type: "feature",
        result: "accepted",
        messages: 2,
        retries: 1,
        tests: [false, true],
        reviews: [{ verdict: "changes_requested", fixes: 2 }],
        ...CURRENT,
      },
    ]);
    assert.equal(await s.task("show", "S-1"), 0);
    const text = s.out.join("\n");
    assert.match(text, /^task: S-1$/m);
    assert.match(text, /^status: accepted$/m);
    assert.match(text, /^agent\/model: backend\/gpt-6\.1-terra$/m);
    assert.match(text, /^messages: 2$/m);
    assert.match(text, /^tokens: 300$/m);
    assert.match(text, /^tests ok\/fail: 1\/1$/m);
    assert.match(text, /task-start/);
    assert.match(text, /task-result {2}accepted \(cli\)/);
    assert.equal(await s.task("show", "nope"), 2);
  });
});

describe("refusal when statistics or analytics are off", () => {
  const ACTIONS = [
    ["begin", "T-1"],
    ["end"],
    ["accept", "T-1"],
    ["reject", "T-1"],
    ["fail", "T-1"],
    ["abandon", "T-1"],
    ["test", "T-1", "--passed"],
    ["review", "T-1", "--approved"],
    ["list"],
    ["show", "T-1"],
  ];

  test("AI_STATS=0 refuses every command with exit code 2 and writes nothing", async () => {
    const s = setup({ AI_STATS: "0" });
    for (const args of ACTIONS) {
      assert.equal(await s.task(...args), 2, args.join(" "));
    }
    assert.match(
      s.out[0],
      /^error: task commands need statistics, which are disabled \(env AI_STATS=0\)/,
    );
    assert.equal(existsSync(s.ctx.paths.outcomes), false);
    assert.equal(existsSync(s.ctx.paths.taskCurrent), false);
    assert.equal(existsSync(s.ctx.paths.runtime), false);
  });

  test("AI_ANALYTICS=0 refuses every command with exit code 2 and writes nothing", async () => {
    const s = setup({ AI_ANALYTICS: "0" });
    for (const args of ACTIONS) {
      assert.equal(await s.task(...args), 2, args.join(" "));
    }
    assert.match(
      s.out[0],
      /^error: task commands need analytics, which is disabled \(env AI_ANALYTICS=0\)/,
    );
    assert.equal(existsSync(s.ctx.paths.outcomes), false);
    assert.equal(existsSync(s.ctx.paths.taskCurrent), false);
  });

  test("the refusal is a JSON object with the reason under --json", async () => {
    const s = setup({ AI_ANALYTICS: "0" });
    assert.equal(await s.run("--json", "task", "begin", "T-1"), 2);
    const data = JSON.parse(s.out.join("\n"));
    assert.equal(data.ok, false);
    assert.equal(data.reason, "analytics-disabled");
    assert.equal(data.lockedBy, "env AI_ANALYTICS=0");
  });

  test("the refusal is in Ukrainian with AI_LANG=uk", async () => {
    const s = setup({ AI_STATS: "0", AI_LANG: "uk" });
    assert.equal(await s.task("begin", "T-1"), 2);
    assert.match(s.out[0], /^error: команди завдань потребують статистики, яку вимкнено/);
  });

  test("a pointer that exists stays untouched when the commands are refused", async () => {
    const s = setup();
    await s.task("begin", "T-1");
    const refused = setup({ AI_STATS: "0" });
    assert.equal(refused.repo.root !== s.repo.root, true);
    const same = (env) =>
      runCli(["--root", s.repo.root, "task", "end"], {
        io: { out() {}, err() {} },
        env: { ...process.env, ...env },
      });
    assert.equal(await same({ AI_STATS: "0" }), 2);
    assert.equal(existsSync(s.ctx.paths.taskCurrent), true);
  });
});

describe("localized output", () => {
  test("task commands speak Ukrainian with AI_LANG=uk", async () => {
    const s = setup({ AI_LANG: "uk" });
    assert.equal(await s.task("begin", "T-1"), 0);
    assert.match(s.out[0], /^завдання T-1 розпочато/);
    await wait();
    assert.equal(await s.task("accept", "T-1"), 0);
    assert.equal(s.out.at(-1), "завдання T-1: прийнято");
    assert.equal(await s.task("review", "T-1"), 2);
    assert.match(s.out.at(-1), /^error: для review потрібен рівно один/);
    assert.equal(await s.task("list"), 0);
    assert.match(s.out.at(-2), /^завдання\s+тип\s+стан/);
  });
});

describe("analytics command", () => {
  const specs = [...batch("a", 6, 3, { ...CURRENT }), ...batch("b", 4, 3, { ...ECONOMY })];

  test("prints a table with Not enough data below the minimum sample", async () => {
    const s = setup();
    seed(s.ctx, specs);
    assert.equal(await s.run("analytics"), 0);
    assert.match(
      s.out[0],
      /^analytics by model: 10 tasks, 10 statistic records, 20 outcome records, since \d{4}-\d{2}-\d{2}$/,
    );
    const current = s.out.find((line) => line.startsWith("gpt-6.1-terra"));
    assert.match(current, /^gpt-6\.1-terra\s+6\s+6\s+3\s+3\s+0\s+0\s+0\s+0\s+50%/);
    const economy = s.out.find((line) => line.startsWith("gpt-5.6-luna"));
    assert.match(economy, /Not enough data/);
    assert.match(s.out.at(-1), /^a success rate needs at least 5 decided tasks$/);
  });

  test("--by, filters and --json are honoured", async () => {
    const s = setup();
    seed(s.ctx, specs);
    assert.equal(await s.run("--json", "analytics", "--by", "agent", "--model", "gpt-5.6-luna"), 0);
    const data = JSON.parse(s.out.join("\n"));
    assert.equal(data.meta.by, "agent");
    assert.equal(data.meta.tasks, 4);
    assert.equal(data.rows[0].key, "backend");
    s.out.length = 0;
    assert.equal(await s.run("analytics", "--by", "color"), 2);
    assert.match(s.out.at(-1), /^error: invalid --by "color"/);
    assert.equal(await s.run("analytics", "--since", "soon"), 2);
    assert.equal(await s.run("analytics", "--since", "2026-12-02", "--until", "2026-12-01"), 2);
    assert.equal(await s.run("analytics", "export"), 2);
  });

  test("an empty history points at the task commands", async () => {
    const s = setup();
    assert.equal(await s.run("analytics"), 0);
    assert.match(
      s.out.at(-1),
      /^no tasks in the selected period; start one with `ai-agent task begin <id>`/,
    );
  });

  test("statistics off still shows the old records with a note", async () => {
    const s = setup({ AI_STATS: "0" });
    seed(s.ctx, specs);
    assert.equal(await s.run("analytics"), 0);
    assert.ok(
      s.out.some((line) => line.startsWith("note: statistics collection is off (env AI_STATS=0)")),
    );
  });

  test("AI_ANALYTICS=0 refuses analytics, recommend and simulate with exit code 2", async () => {
    const s = setup({ AI_ANALYTICS: "0" });
    seed(s.ctx, specs);
    for (const args of [
      ["analytics"],
      ["analytics", "recommend"],
      [
        "analytics",
        "simulate",
        "--agent",
        "backend",
        "--from",
        "gpt-standard",
        "--to",
        "gpt-economy",
      ],
    ]) {
      assert.equal(await s.run(...args), 2, args.join(" "));
    }
    assert.match(s.out[0], /^error: analytics is disabled \(env AI_ANALYTICS=0\)/);
  });

  test("the table is Ukrainian with AI_LANG=uk", async () => {
    const s = setup({ AI_LANG: "uk" });
    seed(s.ctx, specs);
    assert.equal(await s.run("analytics"), 0);
    assert.match(s.out[0], /^аналітика за моделлю: завдань 10/);
    assert.ok(s.out.some((line) => line.includes("Недостатньо даних")));
    assert.ok(s.out.some((line) => line.startsWith("ключ")));
  });
});

describe("analytics recommend and simulate", () => {
  const rich = [
    ...batch("cur", 10, 8, { ...CURRENT, tokens: { input: 1000 }, durationMs: 2000 }),
    ...batch("eco", 10, 8, { ...ECONOMY, tokens: { input: 700 }, durationMs: 1900 }),
  ];

  test("recommend prints the proposal and the skipped candidates", async () => {
    const s = setup();
    seed(s.ctx, rich);
    assert.equal(await s.run("analytics", "recommend"), 0);
    assert.equal(s.out[0], "recommendations (deterministic, no AI call): 1");
    assert.equal(
      s.out[1],
      "backend: gpt-standard -> gpt-economy (confidence medium); success 0 pp, tokens per accepted task -30%, time per accepted task -5%, retries per task 0; tasks 10 / 10",
    );
    assert.ok(
      s.out.includes(
        "not recommended: backend gpt-strong (no comparable tasks of the same role and type)",
      ),
    );
  });

  test("recommend --json returns the structured result", async () => {
    const s = setup();
    seed(s.ctx, rich);
    assert.equal(await s.run("--json", "analytics", "recommend"), 0);
    const data = JSON.parse(s.out.join("\n"));
    assert.equal(data.status, "ok");
    assert.equal(data.recommendations[0].id, "rec:backend:gpt-standard:gpt-economy");
  });

  test("recommend with little data says Not enough data", async () => {
    const s = setup();
    seed(s.ctx, batch("cur", 3, 3, { ...CURRENT }));
    assert.equal(await s.run("analytics", "recommend"), 0);
    assert.ok(s.out.some((line) => line.startsWith("Not enough data to recommend a change")));
  });

  test("recommend is Ukrainian with AI_LANG=uk", async () => {
    const s = setup({ AI_LANG: "uk" });
    seed(s.ctx, rich);
    assert.equal(await s.run("analytics", "recommend"), 0);
    assert.equal(s.out[0], "рекомендації (детерміновані, без виклику ШІ): 1");
    assert.match(s.out[1], /впевненість середня/);
  });

  test("simulate prints the history first and then a labelled forecast", async () => {
    const s = setup();
    seed(s.ctx, rich);
    const args = [
      "analytics",
      "simulate",
      "--agent",
      "backend",
      "--from",
      "gpt-standard",
      "--to",
      "gpt-economy",
      "--tasks",
      "50",
    ];
    assert.equal(await s.run(...args), 0);
    assert.equal(
      s.out[0],
      "simulation for backend: gpt-standard -> gpt-economy (history first, then a forecast)",
    );
    assert.match(
      s.out[1],
      /^actual gpt-standard: 10 decided tasks, success 80%, tokens per task 1000/,
    );
    assert.equal(
      s.out[3],
      "Forecast for 50 tasks (extrapolated from the means above, not a measurement):",
    );
    assert.equal(s.out[4], "  tokens: 50000 -> 35000 (-15000, -30%)");
    assert.equal(s.out[5], "  time: 1m40s -> 1m35s (-5%)");
    assert.equal(s.out[6], "  success rate: 80% -> 80% (0 pp)");
    assert.equal(s.out[7], "  retry risk: similar");
  });

  test("simulate refuses to print a saving below the sample size", async () => {
    const s = setup();
    seed(s.ctx, [...batch("cur", 10, 8, { ...CURRENT }), ...batch("eco", 3, 3, { ...ECONOMY })]);
    assert.equal(
      await s.run(
        "analytics",
        "simulate",
        "--agent",
        "backend",
        "--from",
        "gpt-standard",
        "--to",
        "gpt-economy",
      ),
      0,
    );
    assert.ok(s.out.includes("no saving is shown: Not enough data on one of the sides"));
    assert.ok(!s.out.some((line) => line.startsWith("Forecast")));
  });

  test("simulate validates its options", async () => {
    const s = setup();
    seed(s.ctx, rich);
    const base = ["analytics", "simulate"];
    assert.equal(await s.run(...base), 2);
    assert.match(
      s.out.at(-1),
      /^error: simulate needs --agent <role>, --from <alias> and --to <alias>/,
    );
    assert.equal(
      await s.run(...base, "--agent", "nobody", "--from", "gpt-standard", "--to", "gpt-economy"),
      2,
    );
    assert.equal(
      await s.run(...base, "--agent", "backend", "--from", "gpt-standard", "--to", "gpt-nothing"),
      2,
    );
    assert.match(s.out.at(-1), /unknown model alias "gpt-nothing"/);
    assert.equal(
      await s.run(
        ...base,
        "--agent",
        "backend",
        "--from",
        "gpt-standard",
        "--to",
        "gpt-economy",
        "--tasks",
        "0",
      ),
      2,
    );
    assert.equal(
      await s.run(
        ...base,
        "--agent",
        "backend",
        "--from",
        "gpt-standard",
        "--to",
        "gpt-economy",
        "--tasks",
        "x",
      ),
      2,
    );
  });

  test("simulate is Ukrainian with AI_LANG=uk", async () => {
    const s = setup({ AI_LANG: "uk" });
    seed(s.ctx, rich);
    assert.equal(
      await s.run(
        "analytics",
        "simulate",
        "--agent",
        "backend",
        "--from",
        "gpt-standard",
        "--to",
        "gpt-economy",
        "--tasks",
        "10",
      ),
      0,
    );
    assert.ok(s.out.some((line) => line.startsWith("Прогноз для 10 завдань")));
    assert.ok(s.out.includes("  ризик повторів: схожий"));
  });
});

import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { after, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { runCli } from "../../scripts/ai/lib/cli/index.mjs";
import { CATALOGS, translate } from "../../scripts/ai/lib/i18n/index.mjs";
import { english, known } from "../../scripts/ai/lib/i18n/localized.mjs";
import { updateState } from "../../scripts/ai/lib/state.mjs";
import { CURRENT, DEPS, ECONOMY, batch, seed } from "./analytics-fixtures.mjs";
import { load, makeRepo, openProvider } from "./helpers.mjs";

const ENGINE = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "scripts", "ai", "lib");
const CYRILLIC = /[а-яіїєґ]/i;

const repos = [];
after(() => repos.forEach((repo) => repo.cleanup()));

const online = {
  resolveLauncher: () => ({ ok: true, mode: "native", command: "opencode", source: "opencode" }),
  version: () => ({ raw: "1.0.0", major: 1, minor: 0 }),
  listModels: () => new Set(),
  listProviders: () => [],
  gitCheckIgnore: () => true,
  preflight: async () => ({ ok: true, issues: [], warnings: [] }),
};

const offline = {
  ...online,
  resolveLauncher: () => ({ ok: false, reason: "opencode was not found in PATH" }),
};

function setup(deps = online) {
  const repo = makeRepo();
  repos.push(repo);
  const bare = async (args, env = {}) => {
    const out = [];
    const err = [];
    const io = { out: (line) => out.push(line), err: (line) => err.push(line) };
    const code = await runCli(args, { io, env, deps: { ...deps, io } });
    return { code, out, err, text: [...out, ...err].join("\n") };
  };
  const run = (args, env) => bare(["--root", repo.root, ...args], env);
  return { repo, run, bare };
}

const uk = { AI_LANG: "uk" };
const en = { AI_LANG: "en" };

describe("Ukrainian command output", () => {
  const s = setup();

  test("status", async () => {
    const result = await s.run(["status"], uk);
    assert.match(result.text, /^налаштований профіль: /m);
    assert.match(result.text, /^ефективний профіль: /m);
    assert.match(result.text, /^провайдери:$/m);
    assert.match(result.text, /^ролі:$/m);
    assert.match(result.text, /^недоступні моделі: немає$/m);
    assert.match(result.text, /^останнє перемикання: немає$/m);
    assert.match(result.text, /^незалежне рев'ю: /m);
    assert.match(result.text, /^сесія: немає$/m);
    assert.doesNotMatch(result.text, /configured profile|independent review|unavailable models/);
  });

  test("profiles", async () => {
    const result = await s.run(["profiles"], uk);
    assert.match(
      result.text,
      /провайдери .*; при збої: .*; між провайдерами: (так|ні); пониження моделі: (так|ні); незалежне рев'ю: (так|ні)/,
    );
    const summaries = result.out.filter((line) => /^[ *] \S+: /.test(line));
    assert.ok(summaries.length >= 5, "one summary line per profile");
    assert.doesNotMatch(
      summaries.join("\n"),
      /independent review|cross-provider|downgrade (yes|no)/,
    );
  });

  test("agents", async () => {
    const result = await s.run(["agents"], uk);
    assert.match(result.text, /^активні ролі:$/m);
    assert.match(result.text, /^неактивні ролі:$/m);
    assert.match(result.text, /покрита роллю /);
  });

  test("models with --check", async () => {
    const result = await s.run(["models", "--check"], uk);
    assert.match(result.text, /ВІДСУТНІЙ/);
    assert.match(result.text, /моделей реєстру немає в opencode models: \d+/);
    assert.equal(result.code, 1);
  });

  test("models --check reports a missing launcher in Ukrainian", async () => {
    const result = await setup(offline).run(["models", "--check"], uk);
    assert.match(result.text, /перевірка не вдалася: opencode не знайдено в PATH/);
  });

  test("providers", async () => {
    const plain = await s.run(["providers"], uk);
    assert.match(plain.text, /ввімкнено налаштуваннями/);
    assert.match(plain.text, /^заблоковано: /m);
    assert.match(plain.text, /^підключено: не перевірено \(використайте --check\)$/m);
    const checked = await s.run(["providers", "--check"], uk);
    assert.match(checked.text, /не підключено \(/);
    assert.match(checked.text, /^підключено: немає$/m);
  });

  test("validate", async () => {
    const result = await s.run(["validate"], uk);
    assert.match(
      result.text,
      /^validate: успішно \(активних ролей: \d+, профілів: \d+, псевдонімів: \d+, помилок: 0, попереджень: \d+\)$/m,
    );
    assert.equal(result.code, 0);
  });

  test("doctor", async () => {
    const result = await s.run(["doctor"], uk);
    assert.match(result.text, /^OK\s+версія Node\.js: /m);
    assert.match(result.text, /^OK\s+реєстр: дійсний \(активних ролей: \d+, профілів: \d+\)$/m);
    assert.match(result.text, /^OK\s+налаштований профіль: /m);
    assert.match(
      result.text,
      /^WARN\s+підключені провайдери: не знайдено \(opencode providers login <id>\)$/m,
    );
    assert.match(
      result.text,
      /^WARN\s+локальний overlay: відсутній \(виконайте ai-agent apply\)$/m,
    );
    assert.match(result.text, /^doctor: ok — \d+, попереджень — \d+, помилок — \d+$/m);
    assert.doesNotMatch(result.text, /connected providers|registry:|valid \(/);
  });

  test("doctor with a missing launcher", async () => {
    const result = await setup(offline).run(["doctor"], uk);
    assert.match(result.text, /^FAIL\s+запуск opencode: opencode не знайдено в PATH$/m);
    assert.match(result.text, /^WARN\s+версія opencode: пропущено: opencode недоступний$/m);
    assert.equal(result.code, 1);
  });

  test("slots", async () => {
    const result = await s.run(["slots"], uk);
    assert.match(result.text, /^слоти агентів: зайнято 0 з \d+$/m);
    assert.match(result.text, /^черга: порожня$/m);
    assert.match(result.text, /^блокування файлів: немає$/m);
    assert.match(
      result.text,
      /^налаштування: maxAgents=\d+, очікування в черзі=\d+s, блокування файлів: увімкнено, ttl блокування=\d+s$/m,
    );
    const preview = await s.run(["slots", "clear"], uk);
    assert.equal(preview.code, 2);
    assert.match(
      preview.text,
      /^буде видалено: активних агентів 0, у черзі 0, блокувань файлів 0$/m,
    );
    assert.match(preview.text, /^для підтвердження виконайте `ai-agent slots clear --yes`$/m);
    const cleared = await s.run(["slots", "clear", "--yes"], uk);
    assert.match(cleared.text, /^видалено: активних агентів 0/m);
    const unknown = await s.run(["slots", "bogus"], uk);
    assert.match(
      unknown.text,
      /^error: невідома дія "bogus"; використайте `slots` або `slots clear --yes`$/m,
    );
  });

  test("use, provider and assign", async () => {
    const current = await s.run(["use"], uk);
    assert.match(current.text, /^налаштований профіль: /m);
    const unknownProfile = await s.run(["use", "nope"], uk);
    assert.equal(unknownProfile.code, 2);
    assert.match(unknownProfile.text, /^error: невідомий профіль "nope"; доступні: /m);
    const unknownProvider = await s.run(["provider", "enable", "nope"], uk);
    assert.match(unknownProvider.text, /^error: невідомий провайдер "nope"; доступні: /m);
    const unknownAction = await s.run(["provider", "toggle", "gpt"], uk);
    assert.match(
      unknownAction.text,
      /^error: невідома дія "toggle"; використайте enable або disable$/m,
    );
    const assign = await s.run(["assign"], uk);
    assert.match(assign.text, /^error: assign потребує роль і псевдонім моделі або --clear$/m);
    const cleared = await s.run(["assign", "--clear"], uk);
    assert.match(cleared.text, /^усі ручні призначення скасовано$/m);
    assert.match(cleared.text, /^локальний overlay: .* \(\.opencode\/opencode\.jsonc\)$/m);
  });

  test("apply with warnings", async () => {
    const result = await setup(offline).run(["apply"], uk);
    assert.match(result.text, /^налаштований профіль: /m);
    assert.match(result.text, /^кореневий файл: /m);
    assert.match(
      result.text,
      /^warning: версію opencode не перевірено: opencode не знайдено в PATH$/m,
    );
    assert.doesNotMatch(result.text, /not checked/);
  });

  test("run, resume and the step markers", async () => {
    const conflict = await s.run(["run", "--interactive", "--supervised"], uk);
    assert.equal(conflict.code, 2);
    assert.match(
      conflict.text,
      /^error: --interactive не можна поєднувати з --supervised або --headless$/m,
    );
    const noPrompt = await s.run(["run", "--supervised"], uk);
    assert.match(
      noPrompt.text,
      /^error: headless-запуск потребує промпта: слова після -- або --prompt-file$/m,
    );
    const badStall = await s.run(["run", "--stall-seconds", "x"], uk);
    assert.match(
      badStall.text,
      /^error: параметр --stall-seconds потребує додатного цілого числа$/m,
    );
    const resume = await s.run(["resume"], uk);
    assert.match(resume.text, /^error: resume потребує режиму supervised /m);
    const nothing = await s.run(["resume", "--supervised"], uk);
    assert.equal(nothing.code, 1);
    assert.match(nothing.text, /^результат: failed$/m);
    assert.match(nothing.text, /^перемикань: 0$/m);
    assert.match(nothing.text, /^немає запису сесії: нічого відновлювати$/m);
    const marked = await s.run(["mark", "step-1"], uk);
    assert.match(marked.text, /^позначено: step-1$/m);
    const check = await s.run(["marked", "step-1"], uk);
    assert.match(check.text, /^позначено: step-1$/m);
    const absent = await s.run(["marked", "step-2"], uk);
    assert.equal(absent.code, 1);
    assert.match(absent.text, /^не позначено: step-2$/m);
  });

  test("help keeps the syntax lines and translates the descriptions", async () => {
    const general = await s.bare(["--help"], uk);
    assert.equal(general.code, 0);
    assert.equal(general.out[0], "usage: ai-agent [--root <dir>] [--json] <command> [options]");
    assert.equal(general.out[2], "команди:");
    assert.match(general.text, /^ {2}status {5}профілі, стан провайдерів/m);
    assert.match(general.text, /^ {2}slots {6}активні слоти агентів, черга й блокування файлів$/m);
    assert.match(
      general.text,
      /^виконайте `ai-agent <command> --help`, щоб побачити синтаксис однієї команди$/m,
    );
    const models = await s.run(["models", "--help"], uk);
    assert.deepEqual(models.out, [
      "usage: ai-agent models [--check]",
      "таблиця псевдонімів; --check порівнює з `opencode models`",
    ]);
  });

  test("usage errors keep the usage line and translate the message", async () => {
    const unknown = await s.run(["frobnicate"], uk);
    assert.equal(unknown.code, 2);
    assert.equal(unknown.err[0], 'невідома команда "frobnicate"');
    assert.equal(unknown.err[1].split("\n")[2], "команди:");
    const wrong = await s.run(["status", "extra"], uk);
    assert.equal(wrong.code, 2);
    assert.deepEqual(wrong.err, ["неправильна кількість аргументів", "usage: ai-agent status"]);
    const option = await s.run(["models", "--nope"], uk);
    assert.deepEqual(option.err, ["невідомий параметр --nope", "usage: ai-agent models [--check]"]);
    const value = await s.run(["use", "--root"], uk);
    assert.match(value.err[0], /^параметр --root потребує значення$/);
    const missing = await s.bare(["--json"], uk);
    assert.equal(missing.code, 2);
    assert.equal(missing.err[0], "не вказано команду");
  });
});

describe("English output", () => {
  const s = setup();
  const COMMANDS = [
    ["status"],
    ["profiles"],
    ["agents"],
    ["models", "--check"],
    ["providers", "--check"],
    ["validate"],
    ["doctor"],
    ["slots"],
    ["slots", "clear"],
    ["use"],
    ["models", "--help"],
    ["frobnicate"],
    ["status", "extra"],
  ];

  test("is the same with AI_LANG=en and without a language", async () => {
    for (const args of COMMANDS) {
      const explicit = await s.run(args, en);
      const implicit = await s.run(args, {});
      assert.deepEqual(explicit, implicit, args.join(" "));
    }
    assert.deepEqual(await s.bare(["--help"], en), await s.bare(["--help"], {}));
  });

  test("keeps the established wording", async () => {
    const status = await s.run(["status"], en);
    assert.match(status.text, /^configured profile: /m);
    assert.match(status.text, /^independent review: /m);
    assert.match(status.text, /^session: none$/m);
    const doctor = await s.run(["doctor"], en);
    assert.match(doctor.text, /^OK {3}node: /m);
    assert.match(doctor.text, /^doctor: \d+ ok, \d+ warn, \d+ fail$/m);
    const validate = await s.run(["validate"], en);
    assert.match(
      validate.text,
      /^validate: ok \(\d+ active roles, \d+ profiles, \d+ aliases, 0 errors, \d+ warnings\)$/m,
    );
    const slots = await s.run(["slots"], en);
    assert.match(slots.text, /^agent slots: 0 of \d+ in use$/m);
    const unknown = await s.run(["frobnicate"], en);
    assert.equal(unknown.err[0], 'unknown command "frobnicate"');
    const help = await s.bare(["--help"], en);
    assert.equal(help.out[2], "commands:");
  });
});

describe("JSON output", () => {
  const s = setup();
  const COMMANDS = [
    ["status"],
    ["profiles"],
    ["agents"],
    ["models", "--check"],
    ["providers", "--check"],
    ["validate"],
    ["doctor"],
    ["slots"],
    ["slots", "clear"],
    ["use"],
    ["use", "nope"],
    ["provider", "enable", "nope"],
    ["resume", "--supervised"],
    ["marked", "step-9"],
  ];

  test("is identical in both languages", async () => {
    for (const args of COMMANDS) {
      const english = await s.run([...args, "--json"], en);
      const ukrainian = await s.run([...args, "--json"], uk);
      assert.equal(ukrainian.out.join("\n"), english.out.join("\n"), args.join(" "));
      assert.equal(ukrainian.code, english.code, args.join(" "));
      assert.doesNotMatch(ukrainian.out.join("\n"), CYRILLIC, args.join(" "));
    }
  });

  test("keeps the English warnings of apply", async () => {
    const english = await setup(offline).run(["apply", "--json"], en);
    const ukrainian = await setup(offline).run(["apply", "--json"], uk);
    assert.equal(ukrainian.out.join("\n"), english.out.join("\n"));
    assert.deepEqual(JSON.parse(ukrainian.out.join("\n")).warnings, [
      "opencode version not checked: opencode was not found in PATH",
    ]);
  });

  test("keeps the English message of a refused run", async () => {
    const result = await s.run(["resume", "--supervised", "--json"], uk);
    assert.equal(JSON.parse(result.out.join("\n")).message, "no session record: nothing to resume");
  });
});

describe("language fallback", () => {
  const s = setup();

  test("the locale selects Ukrainian when AI_LANG is not set", async () => {
    const result = await s.run(["profiles"], { LANG: "uk_UA.UTF-8" });
    assert.match(result.text, /незалежне рев'ю/);
  });

  test("AI_LANG wins over the locale", async () => {
    const result = await s.run(["profiles"], { AI_LANG: "en", LANG: "uk_UA.UTF-8" });
    assert.match(result.text, /independent review/);
  });

  test("usage errors follow the locale too", async () => {
    const result = await s.run(["frobnicate"], { LC_ALL: "uk_UA.UTF-8" });
    assert.equal(result.err[0], 'невідома команда "frobnicate"');
  });
});

const OWNED = [
  "cli/index.mjs",
  "cli/inspect.mjs",
  "cli/config.mjs",
  "cli/run.mjs",
  "cli/slots.mjs",
  "cli/format.mjs",
  "doctor.mjs",
  "apply.mjs",
  "supervisor.mjs",
];

const CONSOLE_CALL = /\bio\.(?:out|err)\(/g;
const LINE_CALL = /\b(?:io\.(?:out|err)|lines\.push)\(/g;
const callPattern = (file) => (file === "supervisor.mjs" ? CONSOLE_CALL : LINE_CALL);
const SENTENCE = /[A-Za-z]{3,}[ \t]+[A-Za-z]{3,}/;

function callBody(source, start) {
  let depth = 1;
  let quote = null;
  let index = start;
  for (; index < source.length && depth > 0; index += 1) {
    const char = source[index];
    if (quote) {
      if (char === "\\") index += 1;
      else if (char === quote) quote = null;
    } else if (char === '"' || char === "'" || char === "`") quote = char;
    else if (char === "(") depth += 1;
    else if (char === ")") depth -= 1;
  }
  return source.slice(start, index - 1);
}

function literals(body) {
  const found = [];
  const pattern = /"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)'|`((?:[^`\\]|\\.)*)`/g;
  for (const match of body.matchAll(pattern)) {
    const text = (match[1] ?? match[2] ?? match[3]).replace(/\$\{[^}]*\}/g, "");
    found.push(text.replace(/^\s*(error|warning): /, ""));
  }
  return found;
}

const ALLOWED = [/^usage: ai-agent /];

describe("source scan", () => {
  test("no console output is a bare English sentence", () => {
    const offenders = [];
    for (const file of OWNED) {
      const source = readFileSync(join(ENGINE, file), "utf8");
      for (const match of source.matchAll(callPattern(file))) {
        const body = callBody(source, match.index + match[0].length);
        for (const text of literals(body)) {
          if (ALLOWED.some((pattern) => pattern.test(text))) continue;
          if (SENTENCE.test(text)) offenders.push(`${file}: ${text}`);
        }
      }
    }
    assert.deepEqual(offenders, []);
  });

  test("every catalog key used by the code exists in both languages", () => {
    const missing = [];
    for (const file of [...OWNED, "i18n/localized.mjs"]) {
      const source = readFileSync(join(ENGINE, file), "utf8");
      for (const match of source.matchAll(
        /"((?:common|status|doctor|run)\.[A-Za-z.]*[A-Za-z])"/g,
      )) {
        const key = match[1];
        for (const lang of ["en", "uk"]) {
          const known = Object.values(CATALOGS).some((area) => key in area[lang]);
          if (!known) missing.push(`${file}: ${lang} ${key}`);
        }
      }
    }
    assert.deepEqual(missing, []);
  });

  test("the help summaries cover every command", () => {
    const source = readFileSync(join(ENGINE, "cli/index.mjs"), "utf8");
    const names = [...source.matchAll(/^ {2}(\w+): \{$/gm)].map((match) => match[1]);
    assert.ok(names.length >= 26);
    for (const name of names) {
      assert.ok(`common.cmd.${name}` in CATALOGS.common.en, name);
      assert.ok(`common.cmd.${name}` in CATALOGS.common.uk, name);
    }
  });

  test("the doctor labels are all in the catalog", () => {
    const source = readFileSync(join(ENGINE, "doctor.mjs"), "utf8");
    const labels = new Set(
      [...source.matchAll(/\b(?:check\([^,]+,|markerCheck\()\s*"([^"]+)"/g)].map((m) => m[1]),
    );
    assert.ok(labels.size >= 17, [...labels].join(", "));
    const known = new Set(
      Object.entries(CATALOGS.doctor.en)
        .filter(([key]) => key.startsWith("doctor.name."))
        .map(([, text]) => text),
    );
    for (const label of labels) assert.ok(known.has(label), label);
  });

  test("the static texts matched by the translator stay in sync with their source", () => {
    const sources = {
      "opencode.mjs": ["doctor.launcher.notInPath", "doctor.launcher.notFoundWhere"],
      "adapter/index.mjs": ["run.adapter.unknownVersion"],
    };
    for (const [file, keys] of Object.entries(sources)) {
      const source = readFileSync(join(ENGINE, file), "utf8");
      for (const key of keys) {
        const text = Object.values(CATALOGS)
          .map((area) => area.en[key])
          .find(Boolean);
        assert.ok(source.includes(text), `${file}: ${text}`);
      }
    }
  });
});

describe("root file state after use, provider and assign", () => {
  const markedHost = async (lang) => {
    const s = setup();
    assert.equal((await s.run(["apply"], lang)).code, 0);
    return s;
  };

  test("a marked root file is not reported as foreign", async () => {
    for (const [lang, rootLabel, foreign] of [
      [en, "root:", /root opencode\.jsonc has no generated marker/],
      [uk, "кореневий файл:", /кореневий opencode\.jsonc не має маркера/],
    ]) {
      const s = await markedHost(lang);
      for (const args of [
        ["use", "hybrid"],
        ["provider", "enable", "gpt"],
        ["assign", "--clear"],
      ]) {
        const result = await s.run(args, lang);
        assert.equal(result.code, 0, args.join(" "));
        assert.doesNotMatch(result.text, foreign, args.join(" "));
        assert.doesNotMatch(result.text, /foreign-skipped|чужий файл/, args.join(" "));
        assert.doesNotMatch(result.text, new RegExp(`^${rootLabel}`, "m"), args.join(" "));
        assert.doesNotMatch(result.text, /^warning:/m, args.join(" "));
      }
    }
  });

  test("the JSON state of the root file is not-requested and the rest is unchanged", async () => {
    const s = await markedHost(en);
    const useJson = JSON.parse((await s.run(["use", "hybrid", "--json"], en)).out.join("\n"));
    assert.equal(useJson.root, "not-requested");
    assert.equal(useJson.overlay, "unchanged");
    const applyJson = JSON.parse((await s.run(["apply", "--json"], en)).out.join("\n"));
    assert.equal(applyJson.root, "unchanged");
    const ukJson = (await s.run(["use", "hybrid", "--json"], uk)).out.join("\n");
    assert.equal(JSON.parse(ukJson).root, "not-requested");
  });

  test("apply still reports a real foreign root file in both languages", async () => {
    for (const [lang, state, warning] of [
      [
        en,
        /^root: foreign-skipped \(opencode\.jsonc\)$/m,
        /^warning: root opencode\.jsonc has no generated marker/m,
      ],
      [
        uk,
        /^кореневий файл: чужий файл пропущено \(opencode\.jsonc\)$/m,
        /^warning: кореневий opencode\.jsonc не має маркера/m,
      ],
    ]) {
      const s = setup();
      writeFileSync(join(s.repo.root, "opencode.jsonc"), '{ "theme": "mine" }\n');
      const result = await s.run(["apply"], lang);
      assert.match(result.text, state);
      assert.match(result.text, warning);
      const json = JSON.parse((await s.run(["apply", "--json"], lang)).out.join("\n"));
      assert.equal(json.root, "foreign-skipped");
    }
  });
});

describe("state words and labels generated by the CLI", () => {
  const degraded = async () => {
    const s = setup();
    const ctx = s.repo.ctx({}, Date.now());
    const { settings } = load(ctx);
    await updateState(ctx, (state) => {
      openProvider(state, "gpt", "quota", settings, ctx.now());
      state.lastSwitch = {
        at: ctx.now(),
        from: "hybrid",
        to: "claude-only",
        reason: "gpt: open (quota); claude: disabled",
      };
    });
    return s;
  };

  test("provider and review states are translated in status and providers", async () => {
    const s = await degraded();
    const result = await s.run(["status"], uk);
    assert.match(result.text, /^стан: деградовано \(gpt відкритий\)$/m);
    assert.match(
      result.text,
      /^ {2}gpt \(openai\): відкритий, cooldown ще .*, остання помилка quota, ввімкнено$/m,
    );
    assert.match(result.text, /^ {2}claude \(anthropic\): закритий, ввімкнено$/m);
    assert.match(result.text, /\(gpt: відкритий \(quota\); claude: вимкнено\)$/m);
    assert.match(result.text, /^незалежне рев'ю: (у нормі|деградовано|частково|недоступно)/m);
    assert.doesNotMatch(result.text, /\b(closed|open|disabled|degraded)\b/);
    const providers = await s.run(["providers"], uk);
    assert.match(providers.text, /^gpt \(openai\): відкритий, cooldown ще /m);
    assert.match(providers.text, /^claude \(anthropic\): закритий, /m);
  });

  test("English keeps the stored words", async () => {
    const s = await degraded();
    const result = await s.run(["status"], en);
    assert.match(result.text, /^state: degraded \(gpt open\)$/m);
    assert.match(result.text, /^ {2}claude \(anthropic\): closed, enabled$/m);
    assert.match(result.text, /\(gpt: open \(quota\); claude: disabled\)$/m);
  });

  test("a switch without a failing provider says all providers usable", async () => {
    const s = setup();
    const ctx = s.repo.ctx({}, Date.now());
    await updateState(ctx, (state) => {
      state.lastSwitch = { at: ctx.now(), from: "a", to: "b", reason: "all providers usable" };
    });
    assert.match((await s.run(["status"], uk)).text, /\(усі провайдери придатні\)$/m);
    assert.match((await s.run(["status"], en)).text, /\(all providers usable\)$/m);
  });

  test("role sources are translated", async () => {
    const s = setup();
    assert.equal((await s.run(["assign", "developer", "claude-standard"], en)).code, 0);
    assert.match((await s.run(["status"], uk)).text, /claude-standard \[вручну\]/);
    assert.match((await s.run(["status"], en)).text, /claude-standard \[override\]/);
  });

  test("validation messages are translated and keep the English text in English", async () => {
    const s = setup();
    writeFileSync(
      join(s.repo.root, ".opencode", "agents", "stray.md"),
      "---\ndescription: x\n---\n",
    );
    const ukrainian = await s.run(["validate"], { ...uk, AI_MAX_RETRIES: "99" });
    assert.equal(ukrainian.code, 1);
    assert.match(
      ukrainian.text,
      /^error: maxRetries "99" недійсне \(очікується число від 0 до 10\)$/m,
    );
    assert.match(ukrainian.text, /^warning: файл ролі stray\.md не має запису в реєстрі$/m);
    const english = await s.run(["validate"], { ...en, AI_MAX_RETRIES: "99" });
    assert.match(
      english.text,
      /^error: maxRetries "99" is invalid \(expected a number from 0 to 10\)$/m,
    );
    assert.match(english.text, /^warning: role file stray\.md has no registry entry$/m);
    const json = JSON.parse(
      (await s.run(["validate", "--json"], { ...uk, AI_MAX_RETRIES: "99" })).out.join("\n"),
    );
    assert.deepEqual(json.warnings, ["role file stray.md has no registry entry"]);
  });

  test("every registry check message round-trips and is translated", () => {
    const ukrainian = (key, params) => translate("uk", key, params);
    const keys = Object.keys(CATALOGS.status.en).filter((key) => key.startsWith("status.check."));
    assert.ok(keys.length >= 30);
    for (const key of keys) {
      const params = Object.fromEntries(
        [...CATALOGS.status.en[key].matchAll(/\{(\w+)\}/g)].map((m, i) => [m[1], `v${i}`]),
      );
      const text = english(key, params);
      assert.equal(known(english, text), text, key);
      assert.equal(known(ukrainian, text), ukrainian(key, params), key);
      assert.match(known(ukrainian, text), /[а-яіїєґ]/i, key);
    }
    assert.equal(known(ukrainian, "something else"), "something else");
  });
});

describe("table labels of statistics and analytics", () => {
  const specs = [
    ...batch("a", 6, 3, { ...CURRENT }),
    ...batch("b", 4, 3, { ...ECONOMY }),
    {
      id: "split-1",
      result: "accepted",
      messages: 2,
      split: [
        { agent: "backend", provider: "openai", model: "gpt-6.1-terra" },
        { agent: "backend", provider: "openai", model: "gpt-5.4-mini" },
      ],
    },
  ];
  const seeded = () => {
    const s = setup({ ...online, ...DEPS });
    seed(s.repo.ctx({}, Date.now()), specs);
    return s;
  };

  test("analytics heading and the total, mixed and unknown rows", async () => {
    const s = seeded();
    const ukrainian = await s.run(["analytics"], uk);
    assert.match(ukrainian.out[0], /^аналітика за моделлю: завдань 11/);
    assert.ok(
      ukrainian.out.some((line) => /^усього\s/.test(line)),
      ukrainian.text,
    );
    assert.ok(
      ukrainian.out.some((line) => /^змішано\s/.test(line)),
      ukrainian.text,
    );
    assert.doesNotMatch(ukrainian.text, /^(total|mixed)\s/m);
    const byType = await s.run(["analytics", "--by", "type"], uk);
    assert.match(byType.out[0], /^аналітика за типом: /);
    assert.ok(
      byType.out.some((line) => /^невідомо\s/.test(line)),
      byType.text,
    );
    const byAgent = await s.run(["analytics", "--by", "agent"], uk);
    assert.match(byAgent.out[0], /^аналітика за агентом: /);
    for (const by of ["provider", "day"]) {
      assert.doesNotMatch((await s.run(["analytics", "--by", by], uk)).out[0], /за (provider|day)/);
    }
  });

  test("analytics in English and JSON keep the stored keys", async () => {
    const s = seeded();
    const english = await s.run(["analytics"], en);
    assert.match(english.out[0], /^analytics by model: 11 tasks/);
    assert.ok(english.out.some((line) => /^total\s/.test(line)));
    assert.ok(english.out.some((line) => /^mixed\s/.test(line)));
    const json = async (lang) => {
      const data = JSON.parse((await s.run(["analytics", "--json"], lang)).out.join("\n"));
      delete data.meta.since;
      return data;
    };
    assert.deepEqual(await json(uk), await json(en));
    assert.equal((await json(uk)).totals.key, "total");
  });

  test("statistics total and unknown rows", async () => {
    const s = seeded();
    const ukrainian = await s.run(["stats", "--by", "session"], uk);
    assert.ok(
      ukrainian.out.some((line) => /^усього\s/.test(line)),
      ukrainian.text,
    );
    assert.ok(
      ukrainian.out.some((line) => /^невідомо\s/.test(line)),
      ukrainian.text,
    );
    const english = await s.run(["stats", "--by", "session"], en);
    assert.ok(english.out.some((line) => /^total\s/.test(line)));
    assert.ok(english.out.some((line) => /^unknown\s/.test(line)));
  });
});

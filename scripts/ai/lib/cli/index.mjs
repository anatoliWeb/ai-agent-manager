import { resolve } from "node:path";
import { createContext } from "../context.mjs";
import { defaultDeps, formatDoctor, runDoctor } from "../doctor.mjs";
import { translator } from "../i18n/index.mjs";
import { english } from "../i18n/localized.mjs";
import { parseArgs, splitCommand } from "./args.mjs";
import { apply, assignRole, setProvider, use } from "./config.mjs";
import { failure, localizeParseError } from "./format.mjs";
import { agents, models, profiles, providers, status, validate } from "./inspect.mjs";
import {
  installCommand,
  installFromCommand,
  rollbackCommand,
  uninstallCommand,
  uninstallManagedCommand,
  versionCommand,
} from "./lifecycle.mjs";
import { markCommand, markedCommand, preflightCommand, resumeCommand, runCommand } from "./run.mjs";
import { runPreflight } from "../preflight.mjs";

const usageError = (ctx, key) => failure(translator(ctx), key);

const COMMANDS = {
  status: {
    usage: "status",
    summary: "common.cmd.status",
    handler: (ctx) => status(ctx),
  },
  profiles: {
    usage: "profiles",
    summary: "common.cmd.profiles",
    handler: (ctx) => profiles(ctx),
  },
  agents: {
    usage: "agents",
    summary: "common.cmd.agents",
    handler: (ctx) => agents(ctx),
  },
  models: {
    usage: "models [--check]",
    summary: "common.cmd.models",
    spec: { booleans: ["check"] },
    handler: (ctx, parsed, deps) => models(ctx, { check: Boolean(parsed.flags.check), deps }),
  },
  providers: {
    usage: "providers [--check]",
    summary: "common.cmd.providers",
    spec: { booleans: ["check"] },
    handler: (ctx, parsed, deps) => providers(ctx, { check: Boolean(parsed.flags.check), deps }),
  },
  validate: {
    usage: "validate",
    summary: "common.cmd.validate",
    handler: (ctx) => validate(ctx),
  },
  use: {
    usage: "use [<profile>]",
    summary: "common.cmd.use",
    positionals: [0, 1],
    handler: (ctx, parsed, deps) => use(ctx, { name: parsed.positionals[0], deps }),
  },
  provider: {
    usage: "provider enable|disable <provider>",
    summary: "common.cmd.provider",
    positionals: [2, 2],
    handler: (ctx, parsed, deps) =>
      setProvider(ctx, { action: parsed.positionals[0], name: parsed.positionals[1], deps }),
  },
  assign: {
    usage: "assign <role> <alias> | assign --clear [<role>]",
    summary: "common.cmd.assign",
    spec: { booleans: ["clear"] },
    positionals: [0, 2],
    handler: (ctx, parsed, deps) =>
      assignRole(ctx, {
        role: parsed.positionals[0],
        alias: parsed.positionals[1],
        clear: Boolean(parsed.flags.clear),
        deps,
      }),
  },
  stats: {
    usage:
      "stats [prune | clear --yes | export --format json|csv] [--since <24h|7d|YYYY-MM-DD>] [--until <same>] [--by <field>] [--project|--agent|--model|--provider|--session|--task <value>]",
    summary: "common.cmd.stats",
    spec: {
      values: [
        "since",
        "until",
        "by",
        "format",
        "project",
        "agent",
        "model",
        "provider",
        "session",
        "task",
      ],
      booleans: ["yes"],
    },
    positionals: [0, 1],
    handler: async (ctx, parsed, deps) =>
      (await import("./stats.mjs")).statsCommand(ctx, parsed, deps),
  },
  slots: {
    usage: "slots [clear --yes]",
    summary: "common.cmd.slots",
    spec: { booleans: ["yes"] },
    positionals: [0, 1],
    handler: async (ctx, parsed, deps) =>
      (await import("./slots.mjs")).slotsCommand(ctx, parsed, deps),
  },
  config: {
    usage: "config list | get <key> | set <key> <value> | reset [<key> | --all] --yes",
    summary: "common.cmd.config",
    spec: { booleans: ["yes", "all"] },
    positionals: [1, 3],
    handler: async (ctx, parsed) => (await import("./settings.mjs")).configCommand(ctx, parsed),
  },
  task: {
    usage:
      "task begin <id> [--type <t>] [--openspec <ref>] | end | accept|reject|fail|abandon <id> [--note <text>] | test <id> --passed|--failed [--count N] | review <id> --approved|--changes [--fixes N] | list | show <id>",
    summary: "common.cmd.task",
    spec: {
      values: ["type", "openspec", "note", "count", "fixes"],
      booleans: ["passed", "failed", "approved", "changes"],
    },
    positionals: [1, 2],
    handler: async (ctx, parsed) => (await import("./task.mjs")).taskCommand(ctx, parsed),
  },
  analytics: {
    usage:
      "analytics [recommend | simulate --from <alias> --to <alias> [--tasks N]] [--by model|agent|provider|type|day] [--since <24h|7d|YYYY-MM-DD>] [--until <same>] [--agent|--model|--provider|--type <value>]",
    summary: "common.cmd.analytics",
    spec: {
      values: ["by", "since", "until", "agent", "model", "provider", "type", "from", "to", "tasks"],
    },
    positionals: [0, 1],
    handler: async (ctx, parsed, deps) =>
      (await import("./analytics.mjs")).analyticsCommand(ctx, parsed, deps),
  },
  advisor: {
    usage:
      "advisor analyze|recommend [--model <provider/model>] | propose | list | show <id> | preview <id> | apply <id> --yes [--allow-active] | reject <id> | rollback <id> --yes",
    summary: "common.cmd.advisor",
    spec: { values: ["model"], booleans: ["yes", "allow-active"] },
    positionals: [1, 2],
    handler: async (ctx, parsed, deps) =>
      (await import("./advisor.mjs")).advisorCommand(ctx, parsed, deps),
  },
  web: {
    usage: "web start|stop|status|open [--no-open]",
    summary: "common.cmd.web",
    spec: { booleans: ["no-open"] },
    positionals: [1, 1],
    handler: async (ctx, parsed, deps) => (await import("./web.mjs")).webCommand(ctx, parsed, deps),
  },
  git: {
    usage: "git status | untrack [--yes] [--from <clone>]",
    summary: "common.cmd.git",
    spec: { values: ["from"], booleans: ["yes"] },
    positionals: [1, 1],
    handler: async (ctx, parsed, deps) => (await import("./git.mjs")).gitCommand(ctx, parsed, deps),
  },
  apply: {
    usage: "apply [--force]",
    summary: "common.cmd.apply",
    spec: { booleans: ["force"] },
    handler: (ctx, parsed, deps) => apply(ctx, { force: Boolean(parsed.flags.force), deps }),
  },
  install: {
    usage:
      "install [--force] | install --from <clone> [--version <x.y.z>] [--with-tests] [--dry-run] [--force] [--no-setup] [--git-mode vendored|pinned|submodule] [--yes] | install --rollback [--backup <stamp>]",
    summary: "common.cmd.install",
    spec: {
      values: ["from", "version", "backup", "git-mode"],
      booleans: ["force", "with-tests", "dry-run", "no-setup", "rollback", "yes"],
    },
    handler: (ctx, parsed, deps) => {
      const { flags } = parsed;
      const force = Boolean(flags.force);
      if (flags.rollback) {
        if (flags.from || flags.version) {
          return usageError(ctx, "common.err.rollbackCombined");
        }
        return rollbackCommand(ctx, { backup: flags.backup, force });
      }
      if (flags.backup) return usageError(ctx, "common.err.backupNeedsRollback");
      const fromMode = ["from", "version", "with-tests", "dry-run", "no-setup", "git-mode"].some(
        (name) => flags[name],
      );
      if (!fromMode) return installCommand(ctx, { force, deps });
      return installFromCommand(
        ctx,
        {
          from: flags.from,
          version: flags.version,
          withTests: Boolean(flags["with-tests"]),
          dryRun: Boolean(flags["dry-run"]),
          noSetup: Boolean(flags["no-setup"]),
          gitMode: flags["git-mode"],
          yes: Boolean(flags.yes),
          force,
        },
        deps,
      );
    },
  },
  version: {
    usage: "version",
    summary: "common.cmd.version",
    handler: (ctx) => versionCommand(ctx),
  },
  uninstall: {
    usage: "uninstall --yes | uninstall --managed [--keep-runtime] [--export-stats <file>] [--yes]",
    summary: "common.cmd.uninstall",
    spec: { values: ["export-stats"], booleans: ["yes", "managed", "keep-runtime"] },
    handler: (ctx, parsed) => {
      const { flags } = parsed;
      const yes = Boolean(flags.yes);
      if (flags.managed) {
        return uninstallManagedCommand(ctx, {
          yes,
          keepRuntime: Boolean(flags["keep-runtime"]),
          exportStats: flags["export-stats"],
        });
      }
      if (flags["keep-runtime"] || flags["export-stats"]) {
        return usageError(ctx, "common.err.keepRuntimeNeedsManaged");
      }
      return uninstallCommand(ctx, { yes });
    },
  },
  doctor: {
    usage: "doctor",
    summary: "common.cmd.doctor",
    handler: (ctx, _parsed, deps) => {
      const report = runDoctor(ctx, { deps });
      return { code: report.code, data: report, lines: formatDoctor(report, translator(ctx)) };
    },
  },
  preflight: {
    usage: "preflight",
    summary: "common.cmd.preflight",
    handler: (ctx, parsed, deps) => preflightCommand(ctx, parsed, deps),
  },
  run: {
    usage:
      "run [--role <id>] [--escalate <role[,role]>] [--task <id>] [--cycle <id>] [--session <id>] [--prompt-file <file>] [--supervised|--interactive] [--stall-seconds N] [-- <prompt words>]",
    summary: "common.cmd.run",
    spec: {
      values: ["role", "escalate", "task", "cycle", "session", "prompt-file", "stall-seconds"],
      booleans: ["headless", "supervised", "interactive"],
    },
    positionals: [0, Infinity],
    handler: runCommand,
  },
  resume: {
    usage: "resume [--supervised] [--stall-seconds N]",
    summary: "common.cmd.resume",
    spec: { values: ["stall-seconds"], booleans: ["supervised"] },
    handler: resumeCommand,
  },
  mark: {
    usage: "mark <id> [--note <text>]",
    summary: "common.cmd.mark",
    spec: { values: ["note"] },
    positionals: [1, 1],
    handler: markCommand,
  },
  marked: {
    usage: "marked <id>",
    summary: "common.cmd.marked",
    positionals: [1, 1],
    handler: markedCommand,
  },
};

export function usageText(t = english) {
  const lines = [
    "usage: ai-agent [--root <dir>] [--json] <command> [options]",
    "",
    t("common.help.commands"),
  ];
  for (const [name, command] of Object.entries(COMMANDS)) {
    lines.push(`  ${name.padEnd(10)} ${t(command.summary)}`);
  }
  lines.push("", t("common.help.more"));
  return lines.join("\n");
}

const processIo = {
  out: (line) => process.stdout.write(`${line}\n`),
  err: (line) => process.stderr.write(`${line}\n`),
};

function rootFlag(argv) {
  const at = argv.findIndex((token) => token === "--root" || token.startsWith("--root="));
  if (at === -1) return undefined;
  const token = argv[at];
  return token === "--root" ? argv[at + 1] : token.slice("--root=".length);
}

export async function runCli(argv, { io = processIo, env = process.env, deps = {} } = {}) {
  const early = rootFlag(argv);
  const t = translator(createContext({ env, ...(early ? { root: resolve(early) } : {}) }));
  const fail = (message, short) => {
    io.err(message);
    io.err(short ?? usageText(t));
    return 2;
  };
  if (argv.length === 0 || argv.every((token) => token === "--help" || token === "-h")) {
    usageText(t)
      .split("\n")
      .forEach((line) => io.out(line));
    return 0;
  }
  const { command, args } = splitCommand(argv);
  if (!command) return fail(t("common.err.missingCommand"));
  const entry = COMMANDS[command];
  if (!entry) return fail(t("common.err.unknownCommand", { command }));
  const parsed = parseArgs(args, entry.spec);
  if (parsed.flags.help) {
    io.out(`usage: ai-agent ${entry.usage}`);
    io.out(t(entry.summary));
    return 0;
  }
  const short = `usage: ai-agent ${entry.usage}`;
  if (parsed.errors.length > 0) {
    return fail(parsed.errors.map((error) => localizeParseError(t, error)).join("; "), short);
  }
  const [min, max] = entry.positionals ?? [0, 0];
  if (parsed.positionals.length < min || parsed.positionals.length > max) {
    return fail(t("common.err.wrongArgs"), short);
  }

  const ctx = createContext({
    env,
    ...(parsed.flags.root ? { root: resolve(parsed.flags.root) } : {}),
  });
  const handlerDeps = {
    ...defaultDeps,
    preflight: (ctx, options) => runPreflight(ctx, options),
    loadSupervisor: () => import("../supervisor.mjs"),
    io,
    ...deps,
  };
  try {
    const result = await entry.handler(ctx, parsed, handlerDeps);
    if (parsed.flags.json) io.out(JSON.stringify(result.data, null, 2));
    else for (const line of result.lines) io.out(line);
    return result.code;
  } catch (error) {
    io.err(`error: ${error.localize?.(t) ?? error.message}`);
    return 1;
  }
}

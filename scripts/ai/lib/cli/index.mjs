import { resolve } from "node:path";
import { createContext } from "../context.mjs";
import { defaultDeps, formatDoctor, runDoctor } from "../doctor.mjs";
import { parseArgs, splitCommand } from "./args.mjs";
import { apply, assignRole, setProvider, use } from "./config.mjs";
import { agents, models, profiles, providers, status, validate } from "./inspect.mjs";
import {
  installCommand,
  installFromCommand,
  rollbackCommand,
  uninstallCommand,
  versionCommand,
} from "./lifecycle.mjs";
import { markCommand, markedCommand, resumeCommand, runCommand } from "./run.mjs";

const usageError = (message) => ({
  code: 2,
  data: { ok: false, error: message },
  lines: [`error: ${message}`],
});

const COMMANDS = {
  status: {
    usage: "status",
    summary: "profiles, provider health, role models, review state and session",
    handler: (ctx) => status(ctx),
  },
  profiles: {
    usage: "profiles",
    summary: "list profiles",
    handler: (ctx) => profiles(ctx),
  },
  agents: {
    usage: "agents",
    summary: "list active and inactive roles",
    handler: (ctx) => agents(ctx),
  },
  models: {
    usage: "models [--check]",
    summary: "alias table; --check compares with `opencode models`",
    spec: { booleans: ["check"] },
    handler: (ctx, parsed, deps) => models(ctx, { check: Boolean(parsed.flags.check), deps }),
  },
  providers: {
    usage: "providers [--check]",
    summary: "logical providers, health, blocked list; --check lists logged-in providers",
    spec: { booleans: ["check"] },
    handler: (ctx, parsed, deps) => providers(ctx, { check: Boolean(parsed.flags.check), deps }),
  },
  validate: {
    usage: "validate",
    summary: "validate registries, roles and profiles",
    handler: (ctx) => validate(ctx),
  },
  use: {
    usage: "use [<profile>]",
    summary: "set the local profile and regenerate the overlay; no argument shows the current one",
    positionals: [0, 1],
    handler: (ctx, parsed, deps) => use(ctx, { name: parsed.positionals[0], deps }),
  },
  provider: {
    usage: "provider enable|disable <provider>",
    summary: "enable or disable a provider of the registry on this computer",
    positionals: [2, 2],
    handler: (ctx, parsed, deps) =>
      setProvider(ctx, { action: parsed.positionals[0], name: parsed.positionals[1], deps }),
  },
  assign: {
    usage: "assign <role> <alias> | assign --clear [<role>]",
    summary: "assign a model alias to a role by hand (allowed by the profile), or clear it",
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
    usage: "stats [prune | clear --yes] [--since <24h|7d|YYYY-MM-DD>] [--by <field>]",
    summary: "usage statistics from OpenCode metadata (off unless AI_STATS=1)",
    spec: { values: ["since", "by"], booleans: ["yes"] },
    positionals: [0, 1],
    handler: async (ctx, parsed, deps) =>
      (await import("./stats.mjs")).statsCommand(ctx, parsed, deps),
  },
  slots: {
    usage: "slots [clear --yes]",
    summary: "active agent slots, queue and file leases",
    spec: { booleans: ["yes"] },
    positionals: [0, 1],
    handler: async (ctx, parsed, deps) =>
      (await import("./slots.mjs")).slotsCommand(ctx, parsed, deps),
  },
  apply: {
    usage: "apply [--force]",
    summary: "regenerate the local overlay and the root opencode.jsonc",
    spec: { booleans: ["force"] },
    handler: (ctx, parsed, deps) => apply(ctx, { force: Boolean(parsed.flags.force), deps }),
  },
  install: {
    usage:
      "install [--force] | install --from <clone> [--version <x.y.z>] [--with-tests] [--dry-run] [--force] [--no-setup] | install --rollback [--backup <stamp>]",
    summary:
      "idempotent setup: runtime dir, .gitignore block, generated files, package script; --from copies the manager from a local clone into --root; --rollback undoes the last --from",
    spec: {
      values: ["from", "version", "backup"],
      booleans: ["force", "with-tests", "dry-run", "no-setup", "rollback"],
    },
    handler: (ctx, parsed, deps) => {
      const { flags } = parsed;
      const force = Boolean(flags.force);
      if (flags.rollback) {
        if (flags.from || flags.version) {
          return usageError("--rollback cannot be combined with --from or --version");
        }
        return rollbackCommand(ctx, { backup: flags.backup, force });
      }
      if (flags.backup) return usageError("--backup is only used with --rollback");
      const fromMode = ["from", "version", "with-tests", "dry-run", "no-setup"].some(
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
          force,
        },
        deps,
      );
    },
  },
  version: {
    usage: "version",
    summary: "installed manager version and the source it was installed from",
    handler: (ctx) => versionCommand(ctx),
  },
  uninstall: {
    usage: "uninstall --yes",
    summary: "remove generated files, the .gitignore block and the runtime directory",
    spec: { booleans: ["yes"] },
    handler: (ctx, parsed) => uninstallCommand(ctx, { yes: Boolean(parsed.flags.yes) }),
  },
  doctor: {
    usage: "doctor",
    summary: "check OpenCode, providers, models, plugin, overlay and Git ignore state",
    handler: (ctx, _parsed, deps) => {
      const report = runDoctor(ctx, { deps });
      return { code: report.code, data: report, lines: formatDoctor(report) };
    },
  },
  run: {
    usage:
      "run [--role <id>] [--escalate <role[,role]>] [--task <id>] [--cycle <id>] [--session <id>] [--prompt-file <file>] [--supervised|--interactive] [--stall-seconds N] [-- <prompt words>]",
    summary:
      "lite mode (default): start the OpenCode TUI; supervised mode (AI_AGENT_MODE=supervised or --supervised, alias --headless): supervised run with failover",
    spec: {
      values: ["role", "escalate", "task", "cycle", "session", "prompt-file", "stall-seconds"],
      booleans: ["headless", "supervised", "interactive"],
    },
    positionals: [0, Infinity],
    handler: runCommand,
  },
  resume: {
    usage: "resume [--supervised] [--stall-seconds N]",
    summary: "resume the interrupted session (supervised mode)",
    spec: { values: ["stall-seconds"], booleans: ["supervised"] },
    handler: resumeCommand,
  },
  mark: {
    usage: "mark <id> [--note <text>]",
    summary: "record a completed side effect so resume does not repeat it",
    spec: { values: ["note"] },
    positionals: [1, 1],
    handler: markCommand,
  },
  marked: {
    usage: "marked <id>",
    summary: "exit 0 when the step is recorded, 1 otherwise",
    positionals: [1, 1],
    handler: markedCommand,
  },
};

export function usageText() {
  const lines = ["usage: ai-agent [--root <dir>] [--json] <command> [options]", "", "commands:"];
  for (const [name, command] of Object.entries(COMMANDS)) {
    lines.push(`  ${name.padEnd(10)} ${command.summary}`);
  }
  lines.push("", "run `ai-agent <command> --help` for the syntax of one command");
  return lines.join("\n");
}

const processIo = {
  out: (line) => process.stdout.write(`${line}\n`),
  err: (line) => process.stderr.write(`${line}\n`),
};

export async function runCli(argv, { io = processIo, env = process.env, deps = {} } = {}) {
  const fail = (message, short) => {
    io.err(message);
    io.err(short ?? usageText());
    return 2;
  };
  if (argv.length === 0 || argv.every((token) => token === "--help" || token === "-h")) {
    usageText()
      .split("\n")
      .forEach((line) => io.out(line));
    return 0;
  }
  const { command, args } = splitCommand(argv);
  if (!command) return fail("missing command");
  const entry = COMMANDS[command];
  if (!entry) return fail(`unknown command "${command}"`);
  const parsed = parseArgs(args, entry.spec);
  if (parsed.flags.help) {
    io.out(`usage: ai-agent ${entry.usage}`);
    io.out(entry.summary);
    return 0;
  }
  const short = `usage: ai-agent ${entry.usage}`;
  if (parsed.errors.length > 0) return fail(parsed.errors.join("; "), short);
  const [min, max] = entry.positionals ?? [0, 0];
  if (parsed.positionals.length < min || parsed.positionals.length > max) {
    return fail("wrong number of arguments", short);
  }

  const ctx = createContext({
    env,
    ...(parsed.flags.root ? { root: resolve(parsed.flags.root) } : {}),
  });
  const handlerDeps = {
    ...defaultDeps,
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
    io.err(`error: ${error.message}`);
    return 1;
  }
}

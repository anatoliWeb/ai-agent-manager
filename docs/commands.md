# ai-agent commands

Українська: [uk/commands.md](uk/commands.md)

> Purpose: reference for all commands, flags, exit codes and environment variables.

Overview: [../README.md](../README.md). Settings and profiles: [models-and-profiles.md](models-and-profiles.md), [configuration.md](configuration.md).

Run: `node scripts/ai/ai-agent.mjs <command>` or `npm run ai-agent -- <command>`.

> The output examples below are reproduced from the formatting code (`scripts/ai/lib/cli/*`), not copied from a run. Role names, model names and values come from the current registries; indentation and the lines marked `...` are shortened.

## Common flags

| Flag           | Effect                                                                       |
| -------------- | ---------------------------------------------------------------------------- |
| `--root <dir>` | work with another root (default root: the parent directory of `scripts/`)    |
| `--json`       | print the result data structure instead of text lines                        |
| `--help`, `-h` | syntax of the command (exit 0); without a command it prints the command list |

The command is the first argument that does not start with `-`; `--root <dir>` can be placed anywhere. An unknown command or option and extra arguments give exit code 2.

Output language: `AI_LANG` (`en`, `uk`, `auto`), then the `language` key, then `LC_ALL`, `LC_MESSAGES`, `LANG` (a value that starts with `uk` selects Ukrainian), otherwise English ([configuration.md](configuration.md#language)). Never translated: `--json` output, field names, `AI_*` variables, command and file names, and the log in `.opencode/runtime`.

## Exit codes

| Code | Meaning                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0    | success; for `run`/`resume`: status `done`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| 1    | failure: validation errors, `FAIL` in `doctor`, missing models in `models --check`, status `failed`, unhandled error                                                                                                                                                                                                                                                                                                                                                                                                      |
| 2    | usage error or refusal: unknown command or profile, invalid registry, OpenCode version outside the range, `uninstall`, `uninstall --managed`, `stats clear`, `slots clear` or `config reset` without `--yes`, a refused `task`, `analytics` or `advisor` command (disabled key, invalid argument), unknown `config` key, `web start` or `web open` without `web.enabled`, `--interactive` together with `--supervised`/`--headless`, `--prompt-file` or `resume` outside supervised mode, supervised run without a prompt |
| 3    | `run`/`resume`: status `paused` (no usable provider)                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| 4    | `run`/`resume`: status `stopped` (stopped by the user)                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |

An interactive `run` returns the exit code of OpenCode itself.

## State overview

### status

```powershell
node scripts/ai/ai-agent.mjs status
```

Prints the configured and effective profile, the mode (`mode: lite` or `mode: supervised`), the source of changed settings, the providers (state, cooldown, last error class, whether enabled), the model, variant and alias of every role (`(fallback)` for a non-primary one), unavailable models, the last switch, the state of the independent review and the session record. Exit code 1 if the registry cannot be resolved.

```text
configured profile: hybrid
effective profile: gpt-only
mode: lite
state: degraded (claude open)
settings source: defaults
providers:
  gpt (openai): closed, enabled
  claude (anthropic): open, cooldown 1h00m, last auth, enabled
roles:
  orchestrator  openai/gpt-6.1-terra  medium  gpt-standard
  ...
unavailable models: none
last switch: 2026-12-18T12:00:00.000Z hybrid -> gpt-only (claude: open (auth))
independent review: degraded; uncovered: developer, frontend, backend, devops, qa
session: none
```

The `session:` line shows the state from `session.json`; a record with status `running` whose process is no longer alive is shown as `interrupted`.

### profiles

```powershell
node scripts/ai/ai-agent.mjs profiles
```

One block per profile; `*` marks the configured one.

```text
* hybrid: providers gpt, claude; failover switch; cross-provider yes; downgrade yes; independent review yes
    GPT and Claude by role. ...
```

### agents

```powershell
node scripts/ai/ai-agent.mjs agents
```

A table of active roles (id, mode, preset, effort, tools from the registry), the description of each, and the inactive roles with `covered by`.

### models

```powershell
node scripts/ai/ai-agent.mjs models
node scripts/ai/ai-agent.mjs models --check
```

A table of aliases: alias, full model id, tier, default variant, variants. With `--check` it runs `opencode models` and adds a `listed`/`MISSING` column; exit code 1 if models are missing or the check failed.

```text
gpt-strong       openai/gpt-6.3-astra         strong    high    low/medium/high/xhigh/max    listed
...
all registry models are listed by opencode
```

### providers

```powershell
node scripts/ai/ai-agent.mjs providers
node scripts/ai/ai-agent.mjs providers --check
```

The logical providers with state, cooldown and the settings flag, and the `blocked` list. With `--check` it runs `opencode providers list` and shows which providers are connected (`logged in` or `not logged in (<login command>)`). Exit code 1 if the login check failed.

```text
gpt (openai): closed, enabled by settings, logged in
claude (anthropic): closed, enabled by settings, not logged in (opencode providers login anthropic)
blocked: openrouter, opencode, opencode-go, ollama
logged in: openai (api)
```

The example shows the shape of the lines. The blocked list comes from `providers.json`, and the connected providers come from `opencode providers list`. The output is localized: with `AI_LANG=uk` the same lines read `підключено` and `не підключено (...)` (see [uk/commands.md](uk/commands.md#providers)).

### validate

```powershell
node scripts/ai/ai-agent.mjs validate
```

Validates registries, role files, profiles and settings: an invalid mode (`mode "<value>" is invalid; use one of: lite, supervised`) is an error, a non-loopback `openCode.serverHostname` is a warning. Exit code 0 without errors, 1 with errors.

```text
validate: ok (14 active roles, 5 profiles, 6 aliases, 0 errors, 0 warnings)
```

List of checks: the profile file is readable; an alias has a known provider, tier, model and a `defaultVariant` from `variants`; a provider is not both allowed and blocked; every active role has a file `.opencode/agents/<id>.md` without `model`, `variant`, `small_model`, without `provider/model` literals and with a `description`; profile: `id` equals the file name, `failover` is `switch` or `pause`, `allowedProviders` is non-empty and known, `pause` only with one provider and without `crossProvider`, every active role has an alias (also in `escalation`) of an allowed provider. Numeric settings are checked too: `maxRetries` integer 0-10, `providerCooldownSeconds` and `authCooldownSeconds` from 0 to 7 days, `openCode.stallSeconds` and `toolStallSeconds` from 1 to 86400, `openCode.startupSeconds` from 1 to 3600 (`unit`, `apply.test.mjs`).

### doctor

```powershell
node scripts/ai/ai-agent.mjs doctor
```

Checks Node.js (20+), `standardVersion`, the registry and the configured profile, the OpenCode launcher (modes `native`, `wsl`, `node`, `shell`), the OpenCode version against the range, connected providers, whether the registry models are present in `opencode models`, files in `.opencode/plugins`, the marker of the overlay and of the root `opencode.jsonc`, and Git ignore state (`.opencode/runtime/state.json`, `.opencode/local.json`, `.opencode/opencode.jsonc`). Exit code 1 if there is at least one `FAIL`; `WARN` does not change the code.

```text
OK   node: 22.x.x
OK   standard version: 1.1.0
OK   registry: valid (14 active roles, 5 profiles)
OK   configured profile: hybrid
...
doctor: 10 ok, 2 warn, 0 fail
```

The levels `OK`, `WARN` and `FAIL` are never translated. Doctor also checks the install lock file, the manager version, the Git mode, the submodule (when the lock file records one) and the managed files. The examples above are the English output; with `AI_LANG=uk` the same lines are Ukrainian, as shown in [uk/commands.md](uk/commands.md#doctor).

### preflight

```powershell
node scripts/ai/ai-agent.mjs preflight
```

Checks the actual OpenCode runtime's working directory and availability of Git, Node.js, Bash, plus the package manager selected by the workspace lockfile. It also reads effective permissions with `opencode debug agent` for the coordinator and implementation roles. A supervised `run` and `resume` perform this check automatically before sending any model prompt. A tool counts only if it starts (`--version` succeeds), and Node.js must be 20 or newer. A missing or non-starting required tool, or a required command that is still `ask`/`deny`, blocks the run. Optional tools (`pwsh`, `powershell`, and a package manager that the workspace lockfile does not select) only produce warnings. The tool names, safe and denied commands, lockfile-to-package-manager map and the minimum Node.js version are data in `.opencode/config/preflight.json`. During `run` and `resume` the preflight lines go to stderr, so `--json` output stays valid. This command makes no model or provider request.

## Changing configuration

All commands in this section check the OpenCode version before writing. A major version outside the range blocks the write (exit code 2); a newer minor version gives a warning. The version result is cached in `.opencode/runtime/opencode-version.json` for 24 hours.

### use

```powershell
node scripts/ai/ai-agent.mjs use quality
node scripts/ai/ai-agent.mjs use
```

With a name: validates the profile and the registry, writes `profile` to `.opencode/local.json` and regenerates the overlay. Changes nothing that Git tracks. Without a name it shows the current configured and effective profiles. Exit code 2 for an unknown profile or an invalid registry. If `AI_PROFILE` is set, the command warns that the variable overrides the local setting.

```text
configured profile: hybrid
effective profile: hybrid
overlay: written (.opencode/opencode.jsonc)
root: written (opencode.jsonc)
```

`overlay:` and `root:` take the value `written`, `unchanged` or `foreign-skipped` (a file without the marker was not overwritten). After `use`, `provider` and `assign` the root file is not requested: no `root:` line is printed and `data.root` in `--json` is `not-requested`.

### provider

```powershell
node scripts/ai/ai-agent.mjs provider disable claude
node scripts/ai/ai-agent.mjs provider enable gpt
```

Enables or disables a provider of the registry on this computer (the `disabledProviders` list in `local.json`) and regenerates the overlay. It accepts a provider key from `.opencode/config/providers.json` (`gpt`, `claude` or one you added) or its OpenCode id (`openai`, `anthropic`). A disabled provider behaves like an open one. `enable` also resets the recorded health state of that provider (needed when `AI_AUTO_RECOVERY=false` keeps it open). Exit code 2 for an unknown action or provider. The engine is not tied to GPT or Claude: a new provider is added by an entry in `providers.json` (the field `enabledEnv` is optional) and aliases in `models.json`.

### assign

```powershell
node scripts/ai/ai-agent.mjs assign developer gpt-strong
node scripts/ai/ai-agent.mjs assign --clear developer
node scripts/ai/ai-agent.mjs assign --clear
```

Assigns a model alias from `models.json` to a role by hand (the `roleOverrides` entry in `local.json`) and regenerates the overlay. The alias must belong to a provider allowed by the active profile; the role must be active. An assignment acts like a profile choice: if the provider is unavailable, the role follows the fallback chain. Automatic assignment is a profile (`ai-agent use`). The same through ENV: `AI_ROLE_OVERRIDES=developer=gpt-strong,qa=claude-standard`. `status` marks a role with a manual assignment as `[override]` and a role raised through `--escalate` as `[escalation]`. Exit code 2 for an unknown role, alias or a forbidden provider.

### apply

```powershell
node scripts/ai/ai-agent.mjs apply
node scripts/ai/ai-agent.mjs apply --force
```

Regenerates the overlay and the root `opencode.jsonc` (the only command besides `install` that writes the root file). Exit code 1 and nothing written if the registry is invalid, a numeric setting is invalid or `.opencode/opencode.jsonc` exists without the marker in the first line ("cannot be enforced"); `--force` writes despite errors (a foreign overlay is still not overwritten) and bypasses the version block.

### install, uninstall

```powershell
node scripts/ai/ai-agent.mjs install
node scripts/ai/ai-agent.mjs install --force
node scripts/ai/ai-agent.mjs --root . install --from ../ai-agent-manager --version 0.2.0 --dry-run
node scripts/ai/ai-agent.mjs install --rollback [--backup <stamp>]
node scripts/ai/ai-agent.mjs uninstall --yes
node <engine-dir>/scripts/ai/ai-agent.mjs --root . uninstall --managed [--keep-runtime] [--export-stats <file>] [--yes]
```

`install --from <clone> [--version <x.y.z>] [--dry-run] [--force] [--with-tests] [--no-setup] [--git-mode vendored|pinned]` copies the engine from a local clone into the `--root` project (engine files are managed: files changed by the project are not overwritten, a conflict gives exit code 1, `--force` overwrites after a backup; seed files `.opencode/config|profiles|agents` are copied only when missing; `--with-tests` adds `tests/ai/**`; `--version` refuses a clone whose version differs). It writes `.opencode/ai-agent-manager.lock.json` and creates a backup in `.opencode/runtime/backups/<UTC stamp>/` before changes (the 5 newest are kept). A second plugin copy gives exit code 2. `install --rollback [--backup <stamp>]` restores a backup. Details: [installation.md](installation.md).

Git mode of the host project: in a project without a lock file `install --from` selects `pinned` (the engine is ignored by Git; `.opencode/ai-agent-bootstrap.mjs` and the `ai:prepare` script in `package.json` are added); a project with an existing lock file keeps its `gitMode` (`vendored` for projects of version 0.1.0). `--git-mode vendored|pinned` chooses the mode of a project without a lock file. Pinned mode needs a source that is a clean Git checkout with an https or ssh `origin`: without `--git-mode` the mode falls back to `vendored` otherwise, and with `--git-mode pinned` the command stops with an explanation. For an existing lock file a different `--git-mode` is refused with exit code 2 (use `ai-agent git untrack`). When `--from` is a submodule registered in `.gitmodules`, the lock file records it in the field `submodule`. See [git-integration.md](git-integration.md).

`uninstall --managed [--keep-runtime] [--export-stats <file>] [--yes]` removes what the manager installed: the managed files of the lock file that still match it, the lock file, the bootstrap, the generated configuration with the generated marker, the scripts `ai-agent` and `ai:prepare` of `package.json` when they still have the manager's value, the managed `.gitignore` block, the managed block of `.gitattributes` and `.opencode/runtime`. Without `--yes` it prints the plan (lines `remove:`, `keep (changed locally):`, `keep:`, `never touched:`) and exits with code 2. `--keep-runtime` keeps `.opencode/runtime`; `--export-stats <file>` first writes the statistics as JSON to a new file outside `.opencode/runtime` (an existing file or a path inside the runtime folder is refused). `--keep-runtime` and `--export-stats` need `--managed` (exit code 2 otherwise). Managed files that changed locally, own agents, config and profiles, `.opencode/local.json`, `AGENTS.md`, OpenSpec, a foreign `opencode.jsonc` and the submodule are kept; the command prints the git commands for removing the submodule and commits nothing. If neither a lock file nor a managed `.gitignore` block exists, it stops with "nothing to remove". Run it with the engine of the manager folder (`<engine-dir>`), which the command does not delete. Details: [git-integration.md](git-integration.md#removal).

Described in [installation.md](installation.md). `install`: exit code 0, 1 (invalid registry) or 2 (blocked by version). `uninstall` without `--yes`: exit code 2. With `--yes`, `uninstall` removes only the known state files (`state.json`, `session.json`, `log.jsonl`, `log.jsonl.1`, `opencode-version.json`, `state.lock`, `state.lock.session`) and the `runtime/` directory only if it is empty. The managed `.gitignore` block stays while `.opencode/local.json` or foreign files in `runtime/` exist (by the code of `install.mjs`; `not run`: there is no separate test for this, `lifecycle.test.mjs` checks the general removal of generated files).

The commands `use` and `provider` regenerate only the overlay (`writeRoot: false`) and do not touch the root file. By reading the code (`not run`): if the overlay is foreign or a numeric setting is invalid, they do not handle the refusal of `applyConfiguration` and end with an error (exit code 1), while the local setting (`profile` or `*Enabled`) has already been written to `local.json`.

### version

```powershell
node scripts/ai/ai-agent.mjs version
```

Prints the installed version, the source from the lock file (commit, ref, remote) and the number of locally modified managed files.

## Settings, web panel and Git

### config

```powershell
node scripts/ai/ai-agent.mjs config list
node scripts/ai/ai-agent.mjs config get stats.enabled
node scripts/ai/ai-agent.mjs config set web.enabled true
node scripts/ai/ai-agent.mjs config reset web.enabled --yes
node scripts/ai/ai-agent.mjs config reset --all --yes
```

The command line to the "user overrides" layer (the `overrides` block in `.opencode/local.json`, ignored by Git). The web panel writes the same layer. Keys, ranges and `AI_*` variables: [configuration.md](configuration.md#settings-layers).

- `list` prints a table `key`, `value`, `source`; a locked key has the mark `(locked)` (locks are described in [configuration.md](configuration.md#locks)). `web.host` is shown but not changed.
- `get <key>` prints `key = value (source)`.
- `set <key> <value>` checks the type and range and writes the override. A key that an environment variable locks off (`AI_STATS` or `AI_WEB_ENABLED` with a false value) cannot be switched on (`true`).
- `reset <key>` or `reset --all` removes overrides. Without `--yes` it prints what would be removed and ends with exit code 2. Only the `overrides` block is removed; the rest of `local.json` stays.
- An unknown key or action: exit code 2 with the list of valid keys.

### web

```powershell
node scripts/ai/ai-agent.mjs web start
node scripts/ai/ai-agent.mjs web status
node scripts/ai/ai-agent.mjs web open
node scripts/ai/ai-agent.mjs web stop
```

The local web panel ([web-panel.md](web-panel.md)). `start` and `open` need `web.enabled`; if the key is off, the command prints how to enable it (`ai-agent config set web.enabled true` or `AI_WEB_ENABLED=1`) and ends with exit code 2. `start` reuses a panel of this project that is already running, or starts a separate background process and waits up to 15 s until the panel answers; `open` opens the address in the browser; `--no-open` does not open the browser. `status` prints the state; `stop` stops the panel with a request that carries the run token (processes are not killed by pid). The internal command `web serve` runs the server in the foreground.

### git

```powershell
node scripts/ai/ai-agent.mjs git status
node scripts/ai/ai-agent.mjs git untrack
node scripts/ai/ai-agent.mjs git untrack --yes [--from <clone>]
```

`status` lists the manager files by class with their Git state (tracked, ignored, missing). `untrack` without `--yes` only prints the plan; with `--yes` it checks the lock file, the bootstrap, that no restorable file differs from the lock, and that the pinned source can be verified (`--from`, cache or clone), saves a backup in `.opencode/runtime/backups/`, runs `git rm --cached` on restorable and generated files only, switches the lock file to `pinned` and rewrites the `.gitignore` block. Working files stay on disk; the command never creates a commit. Details: [git-integration.md](git-integration.md).

## Agents, files and statistics

### slots

```powershell
node scripts/ai/ai-agent.mjs slots
node scripts/ai/ai-agent.mjs slots clear --yes
```

Shows active agents (`N of LIMIT`), the wait queue and file leases. The limit `AI_MAX_AGENTS` (default 5, 1-10) includes the coordinator. The OpenCode plugin works like this:

- a coordinator (a session without a parent) is registered when it becomes busy and releases its slot when idle; it is always admitted, even over the limit, because the user started it;
- every call of the `task` tool takes a slot before a sub-agent starts; over the limit the call waits in a queue (FIFO) for up to `AI_AGENT_QUEUE_SECONDS` (default 300), then the model gets an error text; the slot is released when `task` ends (successfully or with an error) or the parent session is idle;
- an agent that edits a file (`edit`, `write`, `apply_patch`) takes a lease on it; another agent that edits the same file waits, then gets an error naming the owning agent. Leases are released when the session is idle, `AI_LEASE_SECONDS` (default 900) pass or the owner is considered dead. When a parent delegates a task (`task`), its leases are released so that the child can take them. Switch off: `AI_FILE_LEASES=0`. Paths outside the repository root and the `bash` tool are not locked.

The state is in `.opencode/runtime/slots.json` and `leases.json`, shared by Windows and WSL processes (the pid of another OS is not checked, only the age of the entry applies). `slots clear` without `--yes` returns 2 and deletes nothing.

### stats

```powershell
node scripts/ai/ai-agent.mjs stats
node scripts/ai/ai-agent.mjs stats --by agent --since 7d
node scripts/ai/ai-agent.mjs stats --since 2026-12-01 --until 2026-12-31 --provider <provider> --task <id>
node scripts/ai/ai-agent.mjs stats export --format csv --since 7d --by agent
node scripts/ai/ai-agent.mjs stats prune
node scripts/ai/ai-agent.mjs stats clear --yes
```

Minimal statistics from the actual OpenCode metadata: provider, model, agent, project (directory name), session, tokens (input, output, cache, reasoning, only if OpenCode returned them), duration, retries, errors (class and status) and model switches. Cost, prices, subscriptions, prompts, responses and headers are not recorded. A missing field stays missing: `-` in the table, not an invented 0. Full description: [statistics.md](statistics.md).

- Collection is on by default. `AI_STATS=0` or the override `stats.enabled=false` (`ai-agent config set stats.enabled false`) stops new records; `stats` then prints `statistics: disabled` with the reason and still shows the records that are stored. Existing records stay until retention expires or `stats clear --yes`. The value of `stats.enabled` in `defaults.json` is ignored.
- The file is `.opencode/runtime/stats.jsonl` (ignored by Git). Storage is limited: `AI_STATS_RETENTION_DAYS` (default 30) and `AI_STATS_MAX_MB` (default 5; when exceeded, the newest records are kept up to 80% of the limit).
- `--by provider|model|agent|project|session|day|kind|task` (default `model`), `--since 24h|7d|YYYY-MM-DD`, `--until <the same forms>`. Filters: `--project`, `--agent`, `--model`, `--provider`, `--session`, `--task <value>`. `stats prune` applies the limits now (the outcome ledger of the task analytics is pruned too), `stats clear --yes` deletes the file. Exit code 2 for an invalid `--by`, `--since`, `--until` (or `--until` earlier than `--since`), for an unknown action and for `clear` without `--yes`.
- `stats export --format json|csv [--since ...] [--until ...] [--by ...] [filters]` writes the data to standard output (default format `json`); the API of the web panel returns the same data. Tokens that the AI Advisor used are counted apart: `stats` prints a separate "advisor usage" line.
- Records are written by the OpenCode plugin (assistant messages with `time.completed`, one per `id`; a retry from `session.status`; an error from a message) and by the supervisor (model switches). Collection works in both modes. A record with the same `id` is not counted twice.

## Task analytics and the AI Advisor

### task

```powershell
node scripts/ai/ai-agent.mjs task begin <id> [--type <t>] [--openspec <ref>]
node scripts/ai/ai-agent.mjs task end [<id>]
node scripts/ai/ai-agent.mjs task accept|reject|fail|abandon <id> [--note <text>]
node scripts/ai/ai-agent.mjs task test <id> --passed|--failed [--count N]
node scripts/ai/ai-agent.mjs task review <id> --approved|--changes [--fixes N]
node scripts/ai/ai-agent.mjs task list
node scripts/ai/ai-agent.mjs task show <id>
```

Records the explicit outcome of a task in `.opencode/runtime/outcomes.jsonl`. The end of an AI answer is never a result: only these commands record one. Without `<id>`, the result, `test` and `review` commands use the current task of `task begin`. All of them refuse with exit code 2 and write nothing when `stats.enabled` or `analytics.enabled` is false. An unknown action, an invalid id, a missing id, a result, `test` or `review` for a task that has no records, `test` without exactly one of `--passed` and `--failed`, `review` without exactly one of `--approved` and `--changes`, and a `--count` or `--fixes` that is not a whole number give exit code 2. A result also clears the current task when it is that task. Details: [analytics.md](analytics.md).

### analytics

```powershell
node scripts/ai/ai-agent.mjs analytics [--by model|agent|provider|type|day] [--since <24h|7d|YYYY-MM-DD>] [--until <same>] [--agent|--model|--provider|--type <value>]
node scripts/ai/ai-agent.mjs analytics recommend
node scripts/ai/ai-agent.mjs analytics simulate --agent <role> --from <alias> --to <alias> [--tasks N]
```

Without an action it prints the table of tasks, results, success rate, tokens, time, retries, provider errors, fallbacks, tests and reviews per group, and a totals row. A rate below the minimum sample (5 decided tasks) is shown as "Not enough data". `recommend` prints deterministic recommendations and the candidates that were skipped, with the reason; `simulate` prints the actual figures of two aliases of one role and then a forecast. Neither calls AI. If analytics are disabled, it exits with code 2 and names the reason; an invalid `--by`, `--since` or `--until`, an unknown action, a missing `--agent`, `--from` or `--to`, an unknown role or alias and an invalid `--tasks` also exit with code 2. Details: [analytics.md](analytics.md).

### advisor

```powershell
node scripts/ai/ai-agent.mjs advisor analyze|recommend [--model <provider/model>]
node scripts/ai/ai-agent.mjs advisor propose
node scripts/ai/ai-agent.mjs advisor list
node scripts/ai/ai-agent.mjs advisor show|preview|reject <id>
node scripts/ai/ai-agent.mjs advisor apply <id> --yes [--allow-active]
node scripts/ai/ai-agent.mjs advisor rollback <id> --yes
```

The optional AI Advisor. `analyze`, `recommend`, `propose`, `preview` and `apply` need `advisor.enabled` and `analytics.enabled`; if one is off, the command exits with code 2 and names the key. `list`, `show`, `reject` and `rollback` work even when the advisor is off. `analyze` and `recommend` are also refused while statistics are off (`stats-disabled`), and `apply` is refused while `AI_ROLE_OVERRIDES` is set (`env-override`). `analyze` and `recommend` call the chosen model with an aggregated payload and use its tokens; `propose` turns the deterministic recommendations into a proposal without an AI call. `apply` and `rollback` print the preview and exit with code 2 without `--yes`; `apply` also refuses while agents or a supervised run are active unless `--allow-active` is given. A failed model call, a timeout, a cancelled request, an invalid answer, a failed validation after apply, a tool-less check that failed (`advisor-unsafe`) and an environment that could not be read (`environment-unavailable`; retry) give exit code 1; other refusals, including `config-too-large`, give exit code 2. Provider entries that only the project's OpenCode files define reach the model only when `advisor.projectProviders` (`AI_ADVISOR_PROJECT_PROVIDERS`) is on. Details: [advisor.md](advisor.md).

## Run and recovery

### run

```powershell
node scripts/ai/ai-agent.mjs run
node scripts/ai/ai-agent.mjs run --role architect
node scripts/ai/ai-agent.mjs run --escalate architect,security
node scripts/ai/ai-agent.mjs run --supervised --prompt-file task.md
node scripts/ai/ai-agent.mjs run --supervised -- "Read the README and list the scripts"
node scripts/ai/ai-agent.mjs run --interactive
```

The mode comes from `AI_AGENT_MODE` (`lite` by default); flags override it for one call.

| Option                        | Effect                                                                                                                                                                                  |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--role <id>`                 | active role (default `orchestrator`)                                                                                                                                                    |
| `--escalate <role[,role]>`    | raised aliases from the `escalation` of the profile for the listed roles, only on request (works in both modes; [models-and-profiles.md](models-and-profiles.md#escalation-on-request)) |
| `--session <id>`              | continue an existing OpenCode session (`-s <id>` in `lite`, session id in `supervised`)                                                                                                 |
| `--supervised`                | force a supervised run (a prompt is needed)                                                                                                                                             |
| `--headless`                  | synonym of `--supervised`                                                                                                                                                               |
| `--interactive`               | force `lite`, even if `AI_AGENT_MODE=supervised`; together with `--supervised`/`--headless` it is a usage error (exit code 2)                                                           |
| `--prompt-file <file>`        | prompt from a file; needs supervised (otherwise exit code 2); not together with words after `--`                                                                                        |
| `--stall-seconds N`           | seconds without events after which the model is treated as stalled (default `openCode.stallSeconds`, 300; while a tool runs, `openCode.toolStallSeconds` applies, 1800)                 |
| `--task <id>`, `--cycle <id>` | identifiers of the task and the cycle for the session record (work in supervised)                                                                                                       |
| `-- <words>`                  | prompt (supervised) or arguments for OpenCode (`lite`)                                                                                                                                  |

Mode `lite`: applies the configuration and starts the TUI `opencode --agent <role>` with the inherited terminal; there is no server and no extra process. The plugin only records failures (see [failover-and-recovery.md](uk/failover-and-recovery.md) (Ukrainian)). If there is no usable provider, it prints a message and returns 3.

Mode `supervised`: takes `session.json` (a second concurrent `run` or `resume` is refused: "another run is active", exit code 1), runs preflight, starts `opencode serve`, sends the prompt, listens to events and on a provider failure retries or switches the model in the same session. A new run starts a clean session record (`cycle`, `sessionId`, step marks, `promptFile` are reset; `gitHead` is kept). A permission request is rejected once and immediately stops the session family; this is a non-provider failure and does not retry or change provider health. Runtime, permission, stalled-tool, server-lost and unattributed subagent failures also do not affect provider health. Without a prompt: exit code 2. It prints progress lines `[ai-agent] ...` and a summary:

```text
[ai-agent] orchestrator -> openai/gpt-6.3-astra (high), profile hybrid/hybrid
[ai-agent] starting OpenCode server
...
result: done
session: ses_...
effective profile: hybrid
switches: 0
done
```

Codes: `done` 0, `failed` 1, `paused` 3, `stopped` 4.

The `--task` value is passed to the supervisor as `taskId` (`cli/run.mjs`).

### resume

```powershell
$env:AI_AGENT_MODE = "supervised"
node scripts/ai/ai-agent.mjs resume
node scripts/ai/ai-agent.mjs resume --supervised
```

Works only in supervised mode (`AI_AGENT_MODE=supervised` or `--supervised`); in `lite` it ends with exit code 2 and the message `resume needs supervised mode (AI_AGENT_MODE=supervised or --supervised)`. Continues an interrupted or paused session from `.opencode/runtime/session.json`. Refuses (exit code 1) if there is no record or another run is still active (status `starting`, `running` or `switching`, the process alive on the same OS); for status `done` it reports that the work is done. A new `run` starts a clean record, while `resume` continues the existing one. The option `--stall-seconds N` is as in `run`. Details: [failover-and-recovery.md](uk/failover-and-recovery.md) (Ukrainian).

### mark, marked

```powershell
node scripts/ai/ai-agent.mjs mark commit:abc123 --note "first commit"
node scripts/ai/ai-agent.mjs marked commit:abc123
```

`mark` records a completed side effect (a commit, a migration, an external request) in `session.json` so that `resume` does not repeat it; `--note` is truncated and redacted. `marked` returns exit code 0 if the step is recorded and 1 if not.

## Environment variables

`AI_*` are parameters of the manager itself, not OpenCode settings. OpenCode does not read them. Exception: the manager sets `AI_AGENT_SUPERVISED=1` itself for `opencode serve` so that the plugin does not record failures twice. The plugin works inside the OpenCode process, so the launcher passes all `AI_*` variables to it (in WSL through `WSLENV`); a variable set after OpenCode started is not seen by the plugin. Priority of settings from higher to lower: a user override (the `overrides` block in `.opencode/local.json`, only for the keys listed in [configuration.md](configuration.md#settings-layers)), `AI_*` variables, the rest of `.opencode/local.json`, `defaults.json`, built-in values. A variable that switches `stats.enabled`, `web.enabled`, `analytics.enabled` or `advisor.enabled` off locks the key: neither `config set` nor the web panel can switch it on. The full table of variables, including `AI_WEB_*` and `AI_LANG`: [configuration.md](configuration.md#environment-variables).

| Variable                                    | Setting key                | Type             | Default     | Effect                                                                                                                                                                           |
| ------------------------------------------- | -------------------------- | ---------------- | ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AI_PROFILE`                                | `profile`                  | string           | `hybrid`    | configured profile                                                                                                                                                               |
| `AI_AGENT_MODE`                             | `mode`                     | string           | `lite`      | mode: `lite` (interactive OpenCode, the plugin records failures) or `supervised` (supervisor with automatic fallback and `resume`); an invalid value is rejected by `validate`   |
| `AI_AUTO_FALLBACK`                          | `autoFallback`             | bool             | `true`      | `false`: failures do not change assignments, the supervisor does not switch (status `failed`)                                                                                    |
| `AI_AUTO_RECOVERY`                          | `autoRecovery`             | bool             | `true`      | `false`: an open provider stays unavailable after the cooldown until it is returned by `ai-agent provider enable <gpt\|claude>` (the command also resets its health state)       |
| `AI_OPENAI_ENABLED`, `AI_ANTHROPIC_ENABLED` | `disabledProviders`        | bool             | `true`      | `false` adds the provider `gpt`/`claude` to the disabled list, `true` removes it. The variable names come from `enabledEnv` in `providers.json`; set your own for a new provider |
| `AI_DISABLED_PROVIDERS`                     | `disabledProviders`        | list             | empty       | disabled providers, comma-separated (registry keys)                                                                                                                              |
| `AI_ROLE_OVERRIDES`                         | `roleOverrides`            | `role=alias,...` | empty       | manual assignment of models to roles ([assign](#assign))                                                                                                                         |
| `AI_MAX_AGENTS`                             | `maxAgents`                | integer 1-10     | `5`         | simultaneously active agents including the coordinator                                                                                                                           |
| `AI_AGENT_QUEUE_SECONDS`                    | `agentQueueSeconds`        | integer          | `300`       | how long a sub-agent waits for a slot before it gets an error                                                                                                                    |
| `AI_FILE_LEASES`                            | `fileLeases`               | bool             | `true`      | protection against several agents editing one file                                                                                                                               |
| `AI_LEASE_SECONDS`                          | `leaseSeconds`             | integer          | `900`       | lifetime of a file lease without a refresh                                                                                                                                       |
| `AI_STATS`                                  | `stats.enabled`            | bool             | `true`      | statistics collection; `AI_STATS=0` switches it off and locks the key                                                                                                            |
| `AI_STATS_RETENTION_DAYS`                   | `stats.retentionDays`      | integer          | `30`        | how many days to keep records                                                                                                                                                    |
| `AI_STATS_MAX_MB`                           | `stats.maxMegabytes`       | number           | `5`         | maximum size of the statistics file                                                                                                                                              |
| `AI_LANG`                                   | `language`                 | `auto\|en\|uk`   | `auto`      | language of command output and of the web panel                                                                                                                                  |
| `AI_ANALYTICS`                              | `analytics.enabled`        | bool             | `true`      | task analytics; a false value locks the key                                                                                                                                      |
| `AI_ADVISOR_ENABLED`                        | `advisor.enabled`          | bool             | `false`     | the optional AI Advisor; a false value locks the key                                                                                                                             |
| `AI_ADVISOR_MODEL`                          | `advisor.model`            | `provider/model` | empty       | the model of the advisor (an id listed by OpenCode that the active profile allows)                                                                                               |
| `AI_ADVISOR_PROJECT_PROVIDERS`              | `advisor.projectProviders` | bool             | `false`     | pass provider entries that only the project's OpenCode files define to the advisor (references only); does not lock the key                                                      |
| `AI_WEB_ENABLED`                            | `web.enabled`              | bool             | `false`     | web panel; a false value locks the key                                                                                                                                           |
| `AI_WEB_HOST`                               | `web.host`                 | string           | `127.0.0.1` | address of the panel; loopback only                                                                                                                                              |
| `AI_WEB_PORT`                               | `web.port`                 | integer 0-65535  | `8095`      | preferred port of the panel; `0` means any free port                                                                                                                             |
| `AI_WEB_AUTO_PORT`                          | `web.autoPort`             | bool             | `true`      | look for the next free port if `web.port` is busy                                                                                                                                |
| `AI_AGENT_CACHE`                            | -                          | directory        | OS cache    | cache of clones read by the bootstrap                                                                                                                                            |
| `AI_MAX_RETRIES`                            | `maxRetries`               | integer          | `2`         | retries on the same provider and switches per task                                                                                                                               |
| `AI_PROVIDER_COOLDOWN_SECONDS`              | `providerCooldownSeconds`  | integer          | `300`       | cooldown duration of an open provider                                                                                                                                            |
| `AI_OPENCODE_BIN`                           | `openCode.bin`             | string           | empty       | path to OpenCode: an executable, `.mjs`/`.cjs`/`.js` (run through `node`) or `wsl`                                                                                               |
| `AI_OPENCODE_WSL_DISTRO`                    | `openCode.wslDistro`       | string           | empty       | WSL distribution (Windows)                                                                                                                                                       |
| `AI_OPENCODE_SERVER_HOST`                   | `openCode.serverHostname`  | string           | `127.0.0.1` | address on which the supervisor starts `opencode serve`; must be loopback (`127.*`, `localhost`, `::1`)                                                                          |
| `AI_OPENCODE_ALLOW_REMOTE_BIND`             | -                          | `1`              | unset       | `1` allows a non-loopback server address; for tests only, never for shared settings. Read from the environment (not from `local.json`)                                           |

Parsing rules: a bool is true for `1`, `true`, `yes`, `on` (case-insensitive), anything else is false; an empty value is ignored; an integer variable accepts whole numbers only.

Other `defaults.json` settings that are changed in `.opencode/local.json`: `authCooldownSeconds` (3600), `failuresToOpen` (thresholds per class), `openCode.providerTimeoutMs`, `openCode.chunkTimeoutMs` (0 = not set), `openCode.startupSeconds` (240), `openCode.stallSeconds` (300, no events from the model), `openCode.toolStallSeconds` (1800, allowed idle time while a tool runs), `openCode.adapter` (empty = chosen by version; the value is the adapter `id`, for example `opencode-v1`), `openCode.serverHostname`, `openCode.testedMajor`, `openCode.testedMinorMax`.

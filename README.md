English | [Українська](README.uk.md)

<p align="center"><img src="docs/assets/logo.svg" width="96" alt="AI Agent Manager logo"></p>

# ai-agent-manager

ai-agent-manager is a dependency-free Node.js (ESM) tool for [OpenCode](https://opencode.ai). It adds agent roles, profiles, provider failover, session recovery, agent limits, file leases, usage statistics, task analytics, an optional AI Advisor and an optional local web panel on top of OpenCode.

The manager does not depend on a vendor. Providers, models, profiles and roles are data files. GPT and Claude are the current seed entries only. OpenCode is the source of the available providers, models and their metadata. The manager invents none of them and tracks no cost or subscription.

Release: 0.2.5. License: [MIT](LICENSE), copyright (c) 2026 anatoliWeb. Third-party licences: [docs/license.md](docs/license.md).

## Quick Start

Open OpenCode (or another AI coding agent) in your project and paste one of these prompts.

Install:

```text
Install AI Agent Manager into this project. Follow the instructions at https://raw.githubusercontent.com/anatoliWeb/ai-agent-manager/main/prompts/INSTALL.en.md
```

Update:

```text
Update AI Agent Manager in this project. Follow the instructions at https://raw.githubusercontent.com/anatoliWeb/ai-agent-manager/main/prompts/UPDATE.en.md
```

Remove:

```text
Remove AI Agent Manager from this project. Follow the instructions at https://raw.githubusercontent.com/anatoliWeb/ai-agent-manager/main/prompts/REMOVE.en.md
```

The install prompt recommends the Git submodule mode: the project tracks `.gitmodules`, the pinned submodule commit, the lock file, a small bootstrap, a one-line plugin launcher and its own agents, config and profiles. It has no copy of `scripts/ai` or `tests/ai`: the engine runs from the submodule.

The short prompt only points the agent at the instructions on the `main` branch. The agent still verifies the source, shows its plan, asks before changing anything, and installs or updates the manager only from a pinned stable release tag (an annotated tag `vMAJOR.MINOR.PATCH` that is reachable from `main` and whose manifest version equals the tag).

The instructions on `main` can change between releases, so read the prompt file if you want to know exactly what the agent will do. The code of the manager itself never comes from `main`: it comes from the tag that the agent verified and shows you. The long manual commands are in [Connect to a project](#connect-to-a-project).

## Requirements

- Node.js 20 or newer.
- OpenCode 1.x. Tested with 1.18.3. The adapter for OpenCode V1 is in `scripts/ai/lib/adapter`. OpenCode Desktop and CLI 2.x are not supported: there is no adapter, and the manager refuses them with an exact message ([docs/opencode-compatibility.md](docs/opencode-compatibility.md)).
- Git (used by `doctor`, by the recovery prompt and by the pinned Git integration).
- The tools must exist in the runtime that executes OpenCode, not only on your desktop: Git, Node.js 20 or newer, Bash, and the package manager of the project lockfile. Under WSL this means the Linux distribution, where Windows `git.exe` and `node.exe` do not count. `ai-agent preflight` checks this and runs before every supervised `run` and `resume` ([docs/installation.md](docs/installation.md#requirements)).
- The manager has no runtime dependencies. `npm install` is needed only to run lint and format checks.

## Run from the manager repository

Run these in the repository that holds the manager (see [Connect to a project](#connect-to-a-project) for another project).

```powershell
opencode --version
opencode providers login openai
opencode providers login anthropic
node scripts/ai/ai-agent.mjs doctor
node scripts/ai/ai-agent.mjs validate
node scripts/ai/ai-agent.mjs use hybrid
node scripts/ai/ai-agent.mjs run
```

`npm run ai-agent -- <command>` is the same entry point. Log in only to the providers you use; with one provider choose `gpt-only` or `claude-only` instead of `hybrid`.

Commands: `status`, `profiles`, `agents`, `models`, `providers`, `doctor`, `validate`, `use`, `provider enable|disable`, `assign`, `apply`, `config`, `task`, `analytics`, `advisor`, `web`, `git`, `install`, `uninstall`, `run`, `resume`, `mark`, `marked`, `slots`, `stats` (with `stats export`), `version`. Details are in [docs/commands.md](docs/commands.md). Examples: [docs/examples.md](docs/examples.md).

## Modes

Set the mode with `AI_AGENT_MODE` or `"mode"` in `.opencode/local.json`. `ai-agent status` prints the active mode.

| Mode             | What `ai-agent run` does                                                                                     | Failover                                                                      |
| ---------------- | ------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------- |
| `lite` (default) | Starts the normal interactive OpenCode. No extra process.                                                    | The plugin records failures. A new assignment applies at the next launch.     |
| `supervised`     | Starts its own `opencode serve` on a loopback address for one run, sends the prompt and watches the session. | Automatic switch to the other allowed provider in the same session; `resume`. |

## Profiles

A profile maps each role to a model alias and lists the allowed providers and the failover rule. Included profiles: `hybrid` (default), `gpt-only`, `claude-only`, `economy`, `quality`. They live in `.opencode/profiles/`. Switch with `ai-agent use <profile>`. The default `hybrid` profile uses three model levels: the strong level only for architecture, security audit and independent review; the standard level for coordination, planning and implementation; the economy level for research, tests, configuration, documents and Git. A fallback tries a sibling alias of the same provider and level first, then the other provider at the same level, then a lower level, and never a stronger one. A stronger model is used only on request (`ai-agent run --escalate ROLE`); the coordinator only recommends it and you confirm. There are no usage statistics yet that compare the models, so no saving is claimed; the analytics and the AI Advisor will refine the levels once enough tasks are decided. Levels, role tables and fallback order, and which profile fits which providers: [docs/models-and-profiles.md](docs/models-and-profiles.md).

## Settings layers

Every setting is resolved from these layers; a later one wins:

1. built-in values;
2. project defaults `.opencode/config/defaults.json`;
3. `.opencode/local.json` (this computer, ignored by Git);
4. environment variables `AI_*`;
5. user overrides: the `overrides` block of `.opencode/local.json`, written only by `ai-agent config set` and the web panel.

Runtime state in `.opencode/runtime/` is never a source of settings. `ai-agent config list` prints every user-settable key with its value and source, and marks a key that an environment variable locks off. The layers, the table of keys and every environment variable are in [docs/configuration.md](docs/configuration.md). [.env.example](.env.example) is a template; the manager does not read `.env` files.

## Languages

English and Ukrainian. The language of command output is `AI_LANG` (`auto`, `en`, `uk`), then the setting `language`, then `LC_ALL`, `LC_MESSAGES`, `LANG`, then English. The web panel has a language switch in its header. `--json` output, field names, variable names and file names are never translated. Documentation: English in `README.md` and `docs/`, Ukrainian in [README.uk.md](README.uk.md) and `docs/uk/`.

## Agent limits and file leases

- `AI_MAX_AGENTS` (1-10, default 5) limits active agents. It counts all active agents of all OpenCode processes of the repository, including the coordinator. Extra sub-agents wait in a queue for up to `AI_AGENT_QUEUE_SECONDS` (default 300).
- Coordinators started by the user are always admitted. Several coordinators can therefore exceed the limit. A global limit is a planned task.
- File leases (`AI_FILE_LEASES`, default on) stop two agents from editing the same file. A lease lasts `AI_LEASE_SECONDS` (default 900) without activity. Leases protect `edit`, `write` and `apply_patch`. They do not protect `bash`.
- `ai-agent slots` shows active agents, the queue and leases.

## Statistics

Statistics are on by default. `AI_STATS=0` (or `ai-agent config set stats.enabled false`) stops new records. Records go to `.opencode/runtime/stats.jsonl`.

- Recorded: time, kind (`message`, `retry`, `error`, `switch`), project directory name, session ids, agent, provider, model, token counts, duration, retry number, error class and status, the model pair of a switch and, for a supervised run, the task id. A record that carries a message id is counted once.
- Never recorded: cost, prompts, responses, headers, file contents. Text fields are redacted and cut to 120 characters.
- Limits: `AI_STATS_RETENTION_DAYS` (default 30) and `AI_STATS_MAX_MB` (default 5).
- Read them with `ai-agent stats [--since 7d] [--by agent]`. `ai-agent stats export --format json|csv` writes to standard output. `stats prune` and `stats clear --yes` remove records.

Details: [docs/statistics.md](docs/statistics.md).

## Task analytics and the AI Advisor

A finished AI answer is not a successful task. Analytics count a task as accepted, rejected or failed only when you say so with `ai-agent task begin|accept|reject|fail|abandon|test|review`. `ai-agent analytics` then shows the success rate, tokens, time, retries and failures per model, agent or provider, and prints "Not enough data" below a minimum sample (5 decided tasks by default). `ai-agent analytics recommend` and `analytics simulate` are deterministic: no AI call, no cost accounting. See [docs/analytics.md](docs/analytics.md).

The AI Advisor is optional and off by default (`advisor.enabled`). It never runs in the background. On request it sends aggregated numbers (never code, prompts or responses) to a model that OpenCode lists and that the active profile allows, and turns the answer into a proposal. Every proposal is previewed, confirmed with `--yes`, applied through the same code as `ai-agent assign`, and can be rolled back. See [docs/advisor.md](docs/advisor.md).

Boundaries: one manager instance serves one project, there is no central panel for several projects, nothing is optimized automatically, and every recommendation is a proposal that you confirm.

## Web panel

An optional local web panel shows the overview, agents, profiles, statistics, sessions and queue and the settings. It is off by default.

```powershell
node scripts/ai/ai-agent.mjs config set web.enabled true
node scripts/ai/ai-agent.mjs web start
node scripts/ai/ai-agent.mjs web status
node scripts/ai/ai-agent.mjs web stop
```

The panel listens on a loopback address only (default port 8095; the next free port is used when it is busy). Every write needs a token of the run, and no endpoint returns secrets, prompts or file contents. It has no npm dependency; the chart library is shipped with its licence notice. The pages update live through Server-Sent Events (indicators, rows and charts refresh in place, filters and unsaved settings are kept, a polling fallback and a connection indicator are built in). Details: [docs/web-panel.md](docs/web-panel.md).

## Connect to a project

The main route is the [Quick Start](#quick-start): a short prompt that points an AI coding agent at the full instructions. The instruction files do not depend on a project name, an operating system or absolute paths:

| Action  | English                                        | Ukrainian                                      |
| ------- | ---------------------------------------------- | ---------------------------------------------- |
| Install | [prompts/INSTALL.en.md](prompts/INSTALL.en.md) | [prompts/INSTALL.uk.md](prompts/INSTALL.uk.md) |
| Update  | [prompts/UPDATE.en.md](prompts/UPDATE.en.md)   | [prompts/UPDATE.uk.md](prompts/UPDATE.uk.md)   |
| Remove  | [prompts/REMOVE.en.md](prompts/REMOVE.en.md)   | [prompts/REMOVE.uk.md](prompts/REMOVE.uk.md)   |

The install instructions recommend the Git submodule mode (`submodule`, no engine copy): the agent finds the newest stable tag, verifies it, adds the manager as a submodule (default path `tools/ai-agent-manager`), checks the tag out, makes a dry run, installs, checks which providers and models really exist, proposes a profile and checks the Git state. The host then commits `.gitmodules`, the submodule pointer (the pinned commit), the lock file, the bootstrap, the one-line plugin launcher `.opencode/plugins/ai-agent-manager.js` and its own `.opencode/agents`, `.opencode/config` and `.opencode/profiles`. `scripts/ai` and `tests/ai` are not copied into the host; the manager tests run inside the submodule.

By hand, run from the project directory. `--root` selects the host project, `--from` points to the submodule (or another local clone) of this repository, and `--version` refuses a clone whose manifest version differs. The commands are plain `node` and `git` calls, so they do not depend on npm, pnpm or yarn.

```powershell
git submodule add https://github.com/anatoliWeb/ai-agent-manager.git tools/ai-agent-manager
git -C tools/ai-agent-manager checkout --detach v0.2.5
node tools/ai-agent-manager/scripts/ai/ai-agent.mjs --root . install --from tools/ai-agent-manager --version 0.2.5 --dry-run
node tools/ai-agent-manager/scripts/ai/ai-agent.mjs --root . install --from tools/ai-agent-manager --version 0.2.5
node tools/ai-agent-manager/scripts/ai/ai-agent.mjs --root . doctor
node tools/ai-agent-manager/scripts/ai/ai-agent.mjs --root . validate
node tools/ai-agent-manager/scripts/ai/ai-agent.mjs --root . git status
```

Use the tag of the release you install in place of `v0.2.5` and `0.2.5`. When the host has a `package.json`, the installer adds the scripts `ai-agent` (`node tools/ai-agent-manager/scripts/ai/ai-agent.mjs --root .`) and `ai:prepare`; run them with your package manager, for example `npm run ai-agent -- doctor` or `pnpm ai-agent doctor`. Without a `package.json` it skips the scripts and never creates the file.

A host that already runs in `pinned` or `vendored` mode moves to the submodule mode with `install --from tools/ai-agent-manager --version <x.y.z> --git-mode submodule`: a dry run first, then `--yes` (it backs up and removes the engine copies, never commits, and `install --rollback` undoes it). Details: [docs/git-integration.md](docs/git-integration.md#migration-of-a-pinned-or-vendored-host).

Without a submodule (a host that is not a Git repository, or one that does not want a submodule), clone the repository next to the project and use that folder in `--from`; this installs in the copy modes below. Before you trust a tag, check that it is annotated, reachable from `origin/main` and that its `scripts/ai/manifest.json` version equals the tag; the instruction files list the exact commands.

What `install` does in the copy modes (`pinned`, `vendored`; in the submodule mode nothing of the engine is copied):

- Engine files (`scripts/ai/**`, `.opencode/plugins/**`) are managed. They are copied and updated. A file that the project changed is never overwritten; it is reported as a conflict and the command exits with 1. `--force` overwrites after a backup.
- Seed files (`.opencode/config/`, `.opencode/profiles/`, `.opencode/agents/`) are copied only when missing. A customized copy is kept. An unmodified copy is updated.
- `--with-tests` also installs `tests/ai/**` as managed files.
- Project-owned files (own agents, own profiles, `.opencode/local.json`) are never touched.
- `.opencode/ai-agent-manager.lock.json` records the version, commit, ref, remote, Git mode and sha256 of every installed file. Commit it.
- A second plugin copy in `.opencode/plugins/` is refused (exit 2). Running the command again changes nothing.
- After copying, the normal setup runs: managed `.gitignore` block, `ai-agent` script in `package.json`, generated OpenCode config. `--no-setup` skips it.

`ai-agent version` prints the installed version, the lock source and the number of locally modified managed files.

### Git modes

`submodule` (recommended, see above), `pinned` and `vendored` are alternatives; one project uses one mode, and the installer refuses a copy mode next to a registered submodule. The mode is the field `gitMode` of the lock file.

A project without a lock file and without a registered submodule is installed in `pinned` mode. The project commits the lock file, the bootstrap `.opencode/ai-agent-bootstrap.mjs` and its own agents, settings and OpenSpec files. The engine (`scripts/ai/**` and the plugin) and the generated files are restored from the pinned version and ignored by Git. A project installed with v0.1.0 stays in `vendored` mode (the engine is tracked) until you run `ai-agent git untrack --yes` (to `pinned`) or migrate it to the submodule mode.

```powershell
node scripts/ai/ai-agent.mjs git status
node .opencode/ai-agent-bootstrap.mjs
```

`git status` lists the manager files by class with their Git state. On a new machine, after cloning a pinned project, run `node .opencode/ai-agent-bootstrap.mjs` (or `npm run ai:prepare`). The bootstrap verifies the pinned commit, the version and the checksums before it writes anything, never downloads a "latest" version and never installs a Git hook. Details: [docs/git-integration.md](docs/git-integration.md).

## Update and roll back

There is no automatic update. Fetch the clone, check out the new tag, run `install` with `--version <new>`, and review conflicts. To go back, run `install --rollback [--backup <stamp>]`. A backup is written to `.opencode/runtime/backups/<UTC stamp>/` before every change, and the newest 5 are kept. Moving from v0.1.0, switching to the pinned mode and the new statistics default are described in [docs/updating.md](docs/updating.md).

## Security

- The manager stores no secrets. Provider logins stay in OpenCode.
- The supervised server binds to a loopback address only. A non-loopback host is refused unless a test sets `AI_OPENCODE_ALLOW_REMOTE_BIND=1`.
- The web panel binds to a loopback address only, checks the `Host` header, needs a token for every write and returns no secrets, prompts or file contents. The token protects against other web pages and DNS rebinding, not against another operating-system account on the same computer: the panel is a single-user local tool.
- The AI Advisor sends only aggregated numbers, only on your action, and runs the model in an empty folder with your real global OpenCode providers and login. It stays without tools through a per-run agent with every permission denied, an inline config with a top-level deny, MCP servers switched off by name and the project config disabled; your global `AGENTS.md` still reaches the model ([docs/advisor.md](docs/advisor.md)).
- The bootstrap verifies the commit and the checksums before it writes a file.
- Files under `.opencode/runtime/` and `.opencode/local.json` are local and must not be committed.
- Details: [docs/security.md](docs/security.md).

## Tests

```powershell
npm test
$env:AI_INTEGRATION = "1"; npm run test:integration
```

- `npm test` runs the unit tests (`tests/ai/*.test.mjs`). They use temporary copies of the registries and fake servers. They need no network and no account.
- The integration tests start a real OpenCode against a local mock provider. They are skipped unless `AI_INTEGRATION=1`.
- Verified: a Windows host with OpenCode 1.18.3 in WSL Debian; unit tests with fake servers; real OpenCode against a local mock provider; the plugin, a lite launch and supervised runs; in the interactive TUI of 1.18.3 (pseudo terminal) the plugin loads, records statistics and registers slots, and the lease hook runs. Matrix and method: [docs/opencode-compatibility.md](docs/opencode-compatibility.md).
- Not verified: real paid provider requests (none were made for the release tests), native Linux and macOS, a lease conflict, the slot queue and a permission prompt inside a TUI session, OpenCode Desktop and CLI 2.x (not supported).

A short summary of the tests is in [docs/testing.md](docs/testing.md). Evidence tables: [docs/uk/verification.md](docs/uk/verification.md) and [docs/uk/testing.md](docs/uk/testing.md) (Ukrainian).

## Limitations

- Native Linux and macOS are not tested. In the interactive TUI only the loading of the plugin (statistics, slot registration, the lease hook) was verified; a lease conflict, the slot queue and a permission prompt inside a TUI session were not driven.
- There is no global limit for several coordinators.
- A stuck shell command started by OpenCode itself is not detected.
- File leases do not cover `bash`.
- OpenCode support: only 1.x. It was verified on 1.18.3 (CLI in WSL; plugin, lite and supervised runs; loading of the plugin in the TUI). OpenCode Desktop and CLI 2.x are NOT supported: there is no adapter, and the manager refuses them with an exact message (checked on 2.5.1). Only project `AGENTS.md`, `instructions`, role files and the configuration from `apply --force` are read by 2.x; the plugin, statistics, slots and leases do not work there ([docs/opencode-compatibility.md](docs/opencode-compatibility.md)).
- One manager instance serves one project. There is no central panel for several projects and no shared statistics between projects.
- Nothing is optimized automatically. Recommendations of the analytics and the AI Advisor are proposals; nothing changes without your confirmation. There is no adaptive routing and no token-saving library, and neither is planned in this release.
- The web panel is a single-user local tool: its token does not protect against another operating-system account on the same computer ([docs/security.md](docs/security.md#web-panel)).
- `opencode models` and `opencode providers list` can be slow; commands that call them (`doctor`, `models --check`, `providers --check`, the advisor) wait for them.
- The pinned mode needs Git and network access (or a cache, a submodule or `--from`) on a new machine.
- In the copy modes (`pinned`, `vendored`) the engine lives at `scripts/ai/` and the plugin at `.opencode/plugins/` of the project. In the submodule mode the engine lives in the submodule and `.opencode/plugins/ai-agent-manager.js` is a launcher.

Open and planned work, with the status of each task, is in [openspec/changes/roadmap-after-v0-1/tasks.md](openspec/changes/roadmap-after-v0-1/tasks.md). The OpenSpec requirements are in [openspec/specs](openspec/specs); the history of the change that built the manager is in [docs/history](docs/history).

## Documentation

- [docs/README.md](docs/README.md): index of the English documents.
- [docs/installation.md](docs/installation.md), [docs/configuration.md](docs/configuration.md), [docs/updating.md](docs/updating.md), [docs/git-integration.md](docs/git-integration.md), [docs/commands.md](docs/commands.md), [docs/models-and-profiles.md](docs/models-and-profiles.md), [docs/statistics.md](docs/statistics.md), [docs/analytics.md](docs/analytics.md), [docs/advisor.md](docs/advisor.md), [docs/web-panel.md](docs/web-panel.md), [docs/architecture.md](docs/architecture.md), [docs/troubleshooting.md](docs/troubleshooting.md), [docs/security.md](docs/security.md), [docs/opencode-compatibility.md](docs/opencode-compatibility.md), [docs/examples.md](docs/examples.md), [docs/testing.md](docs/testing.md), [docs/license.md](docs/license.md).
- [README.uk.md](README.uk.md) and [docs/uk/README.md](docs/uk/README.md): the documentation in Ukrainian.
- [prompts/INSTALL.en.md](prompts/INSTALL.en.md), [prompts/UPDATE.en.md](prompts/UPDATE.en.md), [prompts/REMOVE.en.md](prompts/REMOVE.en.md) and their Ukrainian twins `*.uk.md`: instructions for an AI coding agent.
- [CHANGELOG.md](CHANGELOG.md), [.env.example](.env.example).

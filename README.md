# ai-agent-manager

ai-agent-manager is a dependency-free Node.js (ESM) tool for [OpenCode](https://opencode.ai). It adds agent roles, profiles, provider failover, session recovery, agent limits, file leases and optional usage statistics on top of OpenCode.

The manager does not depend on a vendor. Providers, models, profiles and roles are data files. GPT and Claude are the current seed entries only. OpenCode is the source of the available providers, models and their metadata. The manager invents none of them and tracks no cost or subscription.

Release: 0.1.0. License: not yet chosen; all rights reserved by the author until a licence is added.

## Requirements

- Node.js 20 or newer.
- OpenCode 1.x. Tested with 1.18.3. The adapter for OpenCode V1 is in `scripts/ai/lib/adapter`. A new OpenCode generation needs a new adapter and is not supported yet.
- Git (used by `doctor` and by the recovery prompt).
- The manager has no runtime dependencies. `npm install` is needed only to run lint and format checks.

## Quick start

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

`npm run ai-agent -- <command>` is the same entry point. Log in only to the providers you use.

Commands: `status`, `profiles`, `agents`, `models`, `providers`, `doctor`, `validate`, `use`, `provider enable|disable`, `assign`, `apply`, `install`, `uninstall`, `run`, `resume`, `mark`, `marked`, `slots`, `stats`, `version`. Details are in [docs/uk/commands.md](docs/uk/commands.md) (Ukrainian).

## Modes

Set the mode with `AI_AGENT_MODE` or `"mode"` in `.opencode/local.json`. `ai-agent status` prints the active mode.

| Mode             | What `ai-agent run` does                                                                                     | Failover                                                                      |
| ---------------- | ------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------- |
| `lite` (default) | Starts the normal interactive OpenCode. No extra process.                                                    | The plugin records failures. A new assignment applies at the next launch.     |
| `supervised`     | Starts its own `opencode serve` on a loopback address for one run, sends the prompt and watches the session. | Automatic switch to the other allowed provider in the same session; `resume`. |

## Profiles

A profile maps each role to a model alias and lists the allowed providers and the failover rule. Included profiles: `hybrid` (default), `gpt-only`, `claude-only`, `economy`, `quality`. They live in `.opencode/profiles/`. Switch with `ai-agent use <profile>`. See [docs/configuration.md](docs/configuration.md).

## Agent limits and file leases

- `AI_MAX_AGENTS` (1-10, default 5) limits active agents. It counts all active agents of all OpenCode processes of the repository, including the coordinator. Extra sub-agents wait in a queue for up to `AI_AGENT_QUEUE_SECONDS` (default 300).
- Coordinators started by the user are always admitted. Several coordinators can therefore exceed the limit. A global limit is a planned task.
- File leases (`AI_FILE_LEASES`, default on) stop two agents from editing the same file. A lease lasts `AI_LEASE_SECONDS` (default 900) without activity. Leases protect `edit`, `write` and `apply_patch`. They do not protect `bash`.
- `ai-agent slots` shows active agents, the queue and leases.

## Statistics

Statistics are off. Only `AI_STATS=1` turns them on; no file can. Records go to `.opencode/runtime/stats.jsonl`.

- Recorded: time, kind (`message`, `retry`, `error`, `switch`), project directory name, session ids, agent, provider, model, token counts, duration, retry number, error class and status, and the model pair of a switch.
- Never recorded: cost, prompts, responses, headers, file contents. Text fields are redacted and cut to 120 characters.
- Limits: `AI_STATS_RETENTION_DAYS` (default 30) and `AI_STATS_MAX_MB` (default 5).
- Read them with `ai-agent stats [--since 7d] [--by agent]`. `stats prune` and `stats clear --yes` remove records.

## Connect to a project

Use `install --from`. Run it from the project directory. `--root` selects the host project, `--from` points to a local clone of this repository, and `--version` refuses a clone whose manifest version differs.

```powershell
git clone --branch v0.1.0 --depth 1 https://github.com/anatoliWeb/ai-agent-manager.git ../ai-agent-manager
node ../ai-agent-manager/scripts/ai/ai-agent.mjs --root . install --from ../ai-agent-manager --version 0.1.0 --dry-run
node ../ai-agent-manager/scripts/ai/ai-agent.mjs --root . install --from ../ai-agent-manager --version 0.1.0
```

Prompt for an AI coding agent:

```text
Connect ai-agent-manager to this project.
1. Clone https://github.com/anatoliWeb/ai-agent-manager.git at tag v0.1.0 next to this project:
   git clone --branch v0.1.0 --depth 1 <url> ../ai-agent-manager
2. From this project directory run the install command with --dry-run first, then without it:
   node ../ai-agent-manager/scripts/ai/ai-agent.mjs --root . install --from ../ai-agent-manager --version 0.1.0 --dry-run
   node ../ai-agent-manager/scripts/ai/ai-agent.mjs --root . install --from ../ai-agent-manager --version 0.1.0
3. Run: node scripts/ai/ai-agent.mjs doctor
   Run: node scripts/ai/ai-agent.mjs validate
4. Do not edit the engine files in this project (scripts/ai/** and .opencode/plugins/**). Changes belong to the ai-agent-manager repository.
5. Commit .opencode/ai-agent-manager.lock.json with the other installed files.
```

What `install` does:

- Engine files (`scripts/ai/**`, `.opencode/plugins/**`) are managed. They are copied and updated. A file that the project changed is never overwritten; it is reported as a conflict and the command exits with 1. `--force` overwrites after a backup.
- Seed files (`.opencode/config/`, `.opencode/profiles/`, `.opencode/agents/`) are copied only when missing. A customized copy is kept. An unmodified copy is updated.
- `--with-tests` also installs `tests/ai/**` as managed files.
- Project-owned files (own agents, own profiles, `.opencode/local.json`) are never touched.
- `.opencode/ai-agent-manager.lock.json` records the version, commit, ref, remote and sha256 of every installed file. Commit it.
- A second plugin copy in `.opencode/plugins/` is refused (exit 2). Running the command again changes nothing.
- After copying, the normal setup runs: managed `.gitignore` block, `ai-agent` script in `package.json`, generated OpenCode config. `--no-setup` skips it.

`ai-agent version` prints the installed version, the lock source and the number of locally modified managed files.

## Update and roll back

There is no automatic update. Fetch the clone, check out the new tag, run `install` with `--version <new>`, and review conflicts. To go back, run `install --rollback [--backup <stamp>]`. A backup is written to `.opencode/runtime/backups/<UTC stamp>/` before every change, and the newest 5 are kept. See [docs/updating.md](docs/updating.md).

## Security

- The manager stores no secrets. Provider logins stay in OpenCode.
- The supervised server binds to a loopback address only. A non-loopback host is refused unless a test sets `AI_OPENCODE_ALLOW_REMOTE_BIND=1`.
- Files under `.opencode/runtime/` and `.opencode/local.json` are local and must not be committed.
- Details: [docs/uk/security.md](docs/uk/security.md) (Ukrainian).

## Tests

```powershell
npm test
$env:AI_INTEGRATION = "1"; npm run test:integration
```

- `npm test` runs the unit tests (`tests/ai/*.test.mjs`). They use temporary copies of the registries and fake servers. They need no network and no account.
- The integration tests start a real OpenCode against a local mock provider. They are skipped unless `AI_INTEGRATION=1`.
- Verified: a Windows host with OpenCode in WSL Debian; unit tests with fake servers; real OpenCode against a local mock provider.
- Not verified: real paid provider requests (none were made for the release tests), native Linux and macOS, the interactive TUI.

Evidence tables: [docs/uk/verification.md](docs/uk/verification.md) and [docs/uk/testing.md](docs/uk/testing.md).

## Limitations

- Native Linux and macOS and the interactive TUI are not tested.
- There is no global limit for several coordinators.
- A stuck shell command started by OpenCode itself is not detected.
- File leases do not cover `bash`.
- There is no web panel, no adaptive routing and no token-saving library.
- Only OpenCode 1.x has an adapter.
- The engine must live at `scripts/ai/` and the plugin at `.opencode/plugins/` of the project.

Open and planned work, with the status of each task, is in [openspec/changes/roadmap-after-v0-1/tasks.md](openspec/changes/roadmap-after-v0-1/tasks.md). The OpenSpec requirements are in [openspec/specs](openspec/specs); the history of the change that built the manager is in [docs/history](docs/history).

## Documentation

- [docs/README.md](docs/README.md): index.
- [docs/installation.md](docs/installation.md), [docs/configuration.md](docs/configuration.md), [docs/updating.md](docs/updating.md), [docs/architecture.md](docs/architecture.md).
- [docs/uk/README.md](docs/uk/README.md): full documentation in Ukrainian.
- [CHANGELOG.md](CHANGELOG.md), [.env.example](.env.example).

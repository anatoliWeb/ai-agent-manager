# OpenCode compatibility

Українська: [uk/opencode-compatibility.md](uk/opencode-compatibility.md)

This page records what was run, not what is expected. Every row of the matrix comes from a command that was executed in a scratch project (a Git repository with its own `AGENTS.md`, `openspec/`, `.opencode/agents/` and `opencode.jsonc`) with a local mock provider, plus two single prompts to a free hosted model. Nothing is claimed for a surface that was not driven.

## Summary

- Supported: OpenCode 1.x. Verified on 1.18.3 started through a WSL launcher: plugin, statistics, slots, file leases, project instructions, supervised and lite runs.
- Not supported: OpenCode 2.x (checked on 2.5.1, the bundled CLI of the Desktop application). The manager refuses it with an exact message and no adapter was added: routes, events, plugin format and the terminal UI flags all differ (see [Decision](#decision-no-2x-adapter)).
- On 2.5.1 these parts still work without an adapter: project `AGENTS.md`, `instructions` globs, `.opencode/agents/*.md`, and the generated configuration after `ai-agent apply --force`. The plugin (statistics, slots, leases) does not load.
- The manager never upgrades or downgrades OpenCode.

## What was measured

| Surface                    | Version | How it was driven                                                                                        |
| -------------------------- | ------- | -------------------------------------------------------------------------------------------------------- |
| CLI through a WSL launcher | 1.18.3  | `opencode run` and `opencode serve` inside WSL, project on a Windows drive (`/mnt/<drive>`)              |
| TUI through a WSL launcher | 1.18.3  | `opencode --agent <role> --prompt ...` inside a pseudo terminal (`script`), killed by a timeout          |
| Bundled CLI of the Desktop | 2.5.1   | `opencode-cli run --standalone`, `opencode-cli serve --port <free port>` and the HTTP API of that server |
| Desktop application (GUI)  | 2.5.1   | Not driven. It runs the same engine as the bundled CLI (`opencode-cli serve --service`); GUI not opened  |
| TUI of the bundled CLI     | 2.5.1   | Started without a terminal; rejected the manager's arguments (below). Interactive use not driven         |

Rules of the experiments: every OpenCode process got private `XDG_*` directories, so the user's data, configuration and background service were not touched; the 2.x CLI was always started with `--standalone` or as its own `serve` on a free loopback port, because without these flags it attaches to the background service of the Desktop. Free model requests: 2 prompts (`Reply with OK`); everything else used the mock provider.

## Compatibility matrix

`verified` = run and observed. `not verified` = not run. `unsupported` = run and does not work.

| Feature                                                         | CLI 1.18.3 (WSL)                                            | TUI 1.18.3 (WSL)                | CLI 2.5.1                     | Desktop 2.5.1  | TUI 2.5.1      |
| --------------------------------------------------------------- | ----------------------------------------------------------- | ------------------------------- | ----------------------------- | -------------- | -------------- |
| Plugin loads: full copy in `.opencode/plugins/`                 | verified                                                    | verified                        | unsupported                   | not verified   | not verified   |
| Plugin loads: one-line re-export launcher                       | verified                                                    | not verified                    | unsupported                   | not verified   | not verified   |
| Plugin loads when the engine files are Git-ignored              | verified (copy and launcher)                                | not verified                    | unsupported                   | not verified   | not verified   |
| Plugin loads on a project under `/mnt/<drive>`                  | verified (`/mnt/c`)                                         | verified (`/mnt/c`)             | not applicable                | not applicable | not applicable |
| Statistics (`stats.jsonl`, token fields)                        | verified                                                    | verified                        | unsupported                   | not verified   | not verified   |
| Slot registration and release (`slots.json`)                    | verified                                                    | verified                        | unsupported                   | not verified   | not verified   |
| File lease hook (`tool.execute.before`)                         | verified                                                    | verified                        | unsupported                   | not verified   | not verified   |
| Slot limit with delegated tasks                                 | verified (integration test, see below)                      | not verified                    | unsupported                   | not verified   | not verified   |
| Project `AGENTS.md` in the system prompt                        | verified                                                    | verified                        | verified                      | not verified   | not verified   |
| `instructions` glob (`openspec/**/*.md`) in the system prompt   | verified                                                    | verified                        | verified                      | not verified   | not verified   |
| `.opencode/agents/*.md` role files                              | verified                                                    | verified                        | verified                      | not verified   | not verified   |
| Checkout of the manager (own `AGENTS.md`, `openspec/`) not read | verified                                                    | not verified                    | verified                      | not verified   | not verified   |
| Generated overlay and root `opencode.jsonc` accepted            | verified                                                    | not verified                    | verified (normalized)         | not verified   | not verified   |
| `apply` and lite `run` refuse the generation with a message     | not needed                                                  | not needed                      | verified                      | not verified   | not needed     |
| `doctor` verdict for the generation                             | not verified (unit test only)                               | not applicable                  | not verified (unit test only) | not verified   | not applicable |
| Lite run (`ai-agent run`)                                       | launch command and gate verified; TUI see next column       | verified without `ai-agent run` | unsupported                   | not applicable | unsupported    |
| Supervised run (`ai-agent run --supervised`)                    | verified (integration tests a, h)                           | not applicable                  | unsupported                   | not applicable | not applicable |
| Automatic provider fallback                                     | supervised mode only; tests b to g not re-run in this cycle | not applicable                  | unsupported                   | not applicable | not applicable |

Notes on cells:

- "Plugin loads" means the plugin wrote its runtime files in the project (`.opencode/runtime/slots.json`, `stats.jsonl`, `leases.json`) during a session. On 2.5.1 no runtime folder appeared in any variant.
- "Slot limit with delegated tasks" on 1.18.3 is covered by `tests/ai/integration-plugin.test.mjs` (limits 1 to 3 with parallel delegation). All 9 tests of that file (slot limits, file leases for `edit` and `apply_patch`, statistics, `AI_STATS=0`) passed in this cycle through `opencode run`; the TUI path of the limit was not driven.
- "TUI 1.18.3 verified" covers the loader, the `event` hook (statistics, slot registration) and `tool.execute.before` (the lease file was created for a `write` tool call). A lease conflict between two agents was not produced in the TUI.
- "Lite run, CLI 1.18.3": the launch command, the version gate and the generated configuration are covered by `tests/ai/opencode-compat-launch.test.mjs` and `opencode-compat-gate.test.mjs`; the TUI itself was driven separately (TUI column), not through `ai-agent run`.
- "Desktop 2.5.1 not verified": the application windows were not opened. The behaviour of its engine is the CLI 2.5.1 column; the Desktop is expected to match, which is an inference.
- "Checkout of the manager not read": the scratch project contained a folder with its own `AGENTS.md`, `openspec/`, `.opencode/agents/` and an `opencode.jsonc` with an `instructions` entry. None of their marker strings appeared in the system prompt of either generation.

## Findings

### Plugin loading

- 1.18.3: all four layouts load the plugin: full copy, one-line launcher (`export { default } from "../../<path>/.opencode/plugins/ai-agent-manager.js";`), and both with the engine files Git-ignored (`git ls-files` did not list them). OpenCode does not skip ignored paths.
- 2.5.1: the project plugin file is discovered and refused. The server log and `GET /api/plugin` give the reason: `Plugin must export a default definition with an id and an effect or setup function.` The 1.x plugin exports an async function, which 2.x does not run. `OpenCode 2` documentation says the same: "V1 plugin implementations do not run in V2".
- A lab plugin with the default export `{ id, setup(ctx), server() }` and no imports loaded on both generations: 2.5.1 called `setup` (`ctx.event.subscribe`, `ctx.tool.hook("execute.before", ...)` were available), 1.18.3 called `server()`. So one file can serve both generations in the future; the 2.x half has to be written against the 2.x context.

### Instructions, agents and OpenSpec files

On both generations the system prompt of the main request contained, and only contained: the project `AGENTS.md`, every file matched by the `instructions` globs of the project `opencode.jsonc` (`Instructions from: <path>` lines), and the body of the selected `.opencode/agents/<role>.md`. The manager checkout, placed in a sub folder of the project, was not read: its `AGENTS.md`, its `openspec/`, its `.opencode/agents/` and its own `opencode.jsonc` stayed out of the prompt and out of the agent list. The 2.5.1 server log shows that it watches `AGENTS.md` and `CLAUDE.md` in the project folder and in every ancestor folder, and `~/.claude/CLAUDE.md`. Folders below the project are not searched, so a manager checkout must stay below the project, never above it. The upward search of 1.18.3 was not measured separately.

### Server routes, events and configuration (1.x and 2.x)

| Concern               | 1.x (used by `adapter/v1.mjs`)                                                                                 | 2.5.1 (measured)                                                                                                                                                                |
| --------------------- | -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Health                | `GET /global/health` returns JSON                                                                              | No such route: the same URL returns the web page with status 200. `GET /api/info` returns JSON                                                                                  |
| Authentication        | Basic `opencode:<OPENCODE_SERVER_PASSWORD>`                                                                    | Same; `/api/*` without it answers 401                                                                                                                                           |
| Session               | `POST /session` with `{ title }`                                                                               | `POST /api/session` with `{ title, agent, model: { id, providerID, variant } }`, answer under `data`                                                                            |
| Prompt                | `POST /session/<id>/prompt_async` with agent, model, variant and parts                                         | `POST /api/session/<id>/prompt` with `{ text }`; agent and model belong to the session                                                                                          |
| Abort                 | `POST /session/<id>/abort`                                                                                     | `POST /api/session/<id>/interrupt`                                                                                                                                              |
| Permission reply      | `POST /session/<id>/permissions/<pid>` with `{ response: "reject" }`                                           | `POST /api/session/<id>/permission/<requestID>/reply` with `{ decision: "once" or "always" or "reject" }`                                                                       |
| Event stream          | `GET /event`, objects `{ type, properties }`                                                                   | `GET /api/event`, objects `{ id, type, data }`                                                                                                                                  |
| Assistant message     | `message.updated` with provider, model, tokens, `time.completed`, error                                        | `session.step.started` (agent, model), `session.step.ended` (finish, tokens, cost)                                                                                              |
| Status                | `session.status` (`busy`, `idle`, `retry`), `session.idle`, `session.error`                                    | `session.execution.started` and `session.execution.succeeded`; failure, retry and permission events were not measured                                                           |
| Token fields          | `input`, `output`, `reasoning`, `cache.read`, `cache.write`                                                    | The same field names on `session.step.ended`                                                                                                                                    |
| Configuration keys    | `enabled_providers`, `small_model`, `agent.<role>.model/variant`, `provider.<id>.options.timeout/chunkTimeout` | All accepted and normalized: `policies` (provider.use allow/deny), `agents.title.model`, `agents.<role>.model` with `providerID`, `model`, `variant`, `providers.<id>.settings` |
| Plugin entry          | default async function returning `tool.execute.before(input, output)` and `event({ event })`                   | default `{ id, setup(ctx) }`; hooks are registered on the context; configuration key `plugins`                                                                                  |
| Terminal UI arguments | `opencode --agent <role> [-s <id>]`                                                                            | `Unrecognized flag: --agent in command opencode` (exit 1). Its `run` and other commands attach to the background service unless `--standalone` is given                         |

With `apply --force` the generated overlay and the root `opencode.jsonc` were loaded by a 2.5.1 server: all 15 agent entries (14 roles and the `title` agent from `small_model`) and the provider policy were present, the 14 role files appeared in `GET /api/agent`, and `GET /api/agent/developer` showed the model assigned by the active profile. A model request through a role-assigned model on 2.5.1 was not made.

### Interactive TUI

- 1.18.3 in a pseudo terminal: the TUI started with `--prompt`, sent the prompt (and a second request after a scripted `write` tool call), the plugin recorded two statistics records, left an empty slot table (`slots.json` exists, nothing active after the session) and created the lease file for the tool call. The pseudo terminal was killed by a timeout (exit 124), so the exit path was not exercised.
- 2.5.1: `opencode --agent <role>` is rejected before anything starts. The TUI without that flag could not be driven without a terminal and was not run. Its server did not load the plugin in any case.
- What cannot be measured here without a human: a lease conflict between two agents, the slot queue and a permission prompt inside a TUI session.

## How OpenCode is started by the manager

Lite and supervised start the same OpenCode through the same launcher resolution (`scripts/ai/lib/opencode.mjs`, `resolveLauncher`). The launcher is chosen in this order: `openCode.bin` from `.opencode/local.json`, then `AI_OPENCODE_BIN`, then the first `opencode` found by `where.exe` (Windows) or `command -v`.

| Launcher found                                                   | Mode     | Command pattern                                                   |
| ---------------------------------------------------------------- | -------- | ----------------------------------------------------------------- |
| A `.bat` or `.cmd` whose text calls `wsl [-d <distro>] opencode` | `wsl`    | `wsl.exe -d <distro> --cd <project root> -e opencode <arguments>` |
| `openCode.bin` is `wsl` or only `openCode.wslDistro` is set      | `wsl`    | the same                                                          |
| An `.exe` on Windows, any binary on Linux or macOS               | `native` | `<binary> <arguments>` in the project root                        |
| A `.mjs`, `.cjs` or `.js` file                                   | `node`   | `node <file> <arguments>` (used by tests)                         |
| Another `.bat` or `.cmd`                                         | `shell`  | through `cmd.exe`; arguments with `" & \| < > ^ %` are refused    |

On the measured setup (`opencode.bat` containing `wsl -d <distro> opencode %*`) the mode is `wsl`, the project root is passed as a Windows path to `--cd`, and `.opencode/runtime/opencode-version.json` records `mode: wsl`.

### Lite mode (default)

`ai-agent run [--role <role>] [--escalate a,b] [-- <OpenCode arguments>]`:

1. The version gate runs `opencode --version` (cached for 24 hours in `.opencode/runtime/opencode-version.json`). OpenCode outside the tested range stops the command with exit code 2 before any file is written.
2. `applyConfiguration` writes the generated overlay `.opencode/opencode.jsonc`. It does not write the tracked root `opencode.jsonc` (`ai-agent apply` does).
3. OpenCode is started in the foreground with inherited input and output: `opencode --agent <role> [-s <session>] [extra arguments]`, in the project root, with the manager variables (`AI_*`) forwarded into WSL through `WSLENV`.
4. Nothing supervises the session. The plugin inside OpenCode records provider failures, statistics, slots and leases. There is no automatic model switch; the user changes the profile or the role assignment and runs `ai-agent apply`.

Windows with WSL, exact command (distro name from the launcher): `wsl.exe -d <distro> --cd <project root> -e opencode --agent orchestrator`.

### Supervised mode

Chosen by `ai-agent run --supervised -- <prompt>`, the old `--headless`, `AI_AGENT_MODE=supervised` or `mode` in `.opencode/local.json`. `--interactive` forces lite.

1. Version check and adapter choice (`resolveAdapter`). An OpenCode without an adapter ends the run as `failed` with the message below and sends nothing.
2. `applyConfiguration` writes the overlay, then `startServer` starts `opencode serve --port <free port> --hostname 127.0.0.1` through the same launcher (`wsl.exe -d <distro> --cd <root> -e opencode serve ...` under WSL). The server password is random, passed as `OPENCODE_SERVER_PASSWORD`; `AI_AGENT_SUPERVISED=1` tells the plugin not to record provider failures itself. Both variables are forwarded through `WSLENV`. A non-loopback host is refused.
3. The manager waits for `GET /global/health` to return JSON. An answer that is a web page ends the start with an error (this is what a 2.x server returns).
4. It creates a session, sends the prompt with `prompt_async`, reads `/event`, classifies provider errors, aborts a stalled or rate-limited attempt, switches model or provider through the generated configuration and continues the same session. Permission requests are rejected. On exit the server is stopped (`pkill -f "opencode serve --port <port>"` inside WSL).

### Differences between lite and supervised

|                              | Lite                                         | Supervised                                                         |
| ---------------------------- | -------------------------------------------- | ------------------------------------------------------------------ |
| OpenCode process             | TUI in the foreground                        | Headless `opencode serve` owned by the manager                     |
| Input                        | The user                                     | One prompt (`--prompt-file`, arguments)                            |
| Automatic provider switching | No                                           | Yes (retry, stall watchdog, circuit breaker, continuation prompt)  |
| Permission requests          | Answered by the user                         | Rejected                                                           |
| Plugin                       | Records failures, statistics, slots, leases  | Statistics, slots, leases; failures are recorded by the supervisor |
| Resume after a crash         | OpenCode's own session resume (`-s`)         | `ai-agent resume`                                                  |
| Adapter needed               | No, only the version gate and the 1.x plugin | Yes (`adapter/v1.mjs`)                                             |

### Exact messages for an unsupported generation

```
error: 2.5.1 is outside the tested range (1.x up to 1.18); the manager has no adapter for this generation; refusing to write version-specific keys (use --force to override)
```

`ai-agent apply` (without `--force`) and `ai-agent run` (lite) print it; both were run against the real 2.5.1 executable and exited with code 2. `doctor` shows the same verdict as a warning on the `opencode version` line (unit test only). A supervised run (`run --supervised`, also run against the real executable, exit code 1) ends with:

```
OpenCode 2.5.1 has no adapter (supported: 1.x); automatic switching is unavailable (OpenCode 2.x serves its API under /api, streams other event names, takes the model per session, loads plugins only as { id, setup } definitions and its terminal UI has no --agent flag, so the manager plugin, supervised runs and lite runs do not work on it). Do not upgrade or downgrade OpenCode for this; add an adapter instead
```

`apply --force` writes the configuration anyway. On 2.5.1 it is read correctly (see above); the plugin features stay off.

## Decision: no 2.x adapter

The decision rule was to add an adapter only when routes and events are nearly the same. They are not: the route prefix, the health check, the way a prompt names its agent and model, the permission reply, the event stream envelope and every event name used by `adapter/v1.mjs` differ, and the plugin that carries slots, leases and statistics needs a rewrite against the 2.x context. This is a new adapter plus a new plugin entry, which is a separate task (AGENTS.md: new adapters are separate tasks), not a mapping table.

What a 2.x task would have to do, with the measured facts above as input: a `v2.mjs` adapter (`healthPath` `/api/info`, driver for `/api/session` routes, `normalizeEvent` for `session.step.*`, `session.execution.*`, error, retry and permission events that still have to be measured); a default export of the plugin that also carries `{ id, setup }`; a launch path that never uses `--agent` on the 2.x TUI; integration tests with the mock provider against 2.x started with `serve` on a free port.

## Re-measuring

The scratch layout used here is small: a Git repository with `AGENTS.md`, `openspec/specs/*.md`, `.opencode/agents/<role>.md`, `opencode.jsonc` (`instructions`, a mock provider) and a sub folder that imitates the manager checkout with its own `AGENTS.md` and `openspec/`. Run the OpenCode under test with private `XDG_DATA_HOME`, `XDG_CONFIG_HOME`, `XDG_CACHE_HOME`, `XDG_STATE_HOME` and, for 2.x, `--standalone`. Compare the system prompt that reaches the mock provider with the marker strings. Update the matrix only with cells that were run.

## Open points

- Desktop 2.5.1 GUI, the 2.5.1 TUI, a lease conflict and the slot limit inside a TUI session were not driven.
- 2.x error, retry and permission events were not measured, so any future adapter starts from the list above, not from guesses.
- One trivial prompt through WSL on a project on a Windows drive took between 8 and 170 seconds on the measured machine (the first run of a project installs the provider package; the spread was not investigated). Keep `openCode.startupSeconds` generous for supervised runs there.
- `doctor` was not run against the real 2.5.1 executable: it also runs `providers list` and `models`, which attach to the background service of the Desktop application. The `doctor` verdict for 2.5.1 is covered by a unit test only.

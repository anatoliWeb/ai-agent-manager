# Architecture

Українська: [uk/architecture.md](uk/architecture.md)

> Purpose: show which components the manager consists of, how data moves and which configuration layers apply.

Overview and the file map: [../README.md](../README.md) and [uk/README.md](uk/README.md) (Ukrainian, with the full file map).

## Eleven components

| #   | Component               | Files                                                                                                                   | What it does                                                        |
| --- | ----------------------- | ----------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| 1   | Agent Registry          | `.opencode/config/agents.json`, `.opencode/agents/*.md`, `scripts/ai/lib/registry.mjs` (`loadRegistry`, `activeRoles`)  | List of active and inactive roles, modes, permissions in role files |
| 2   | Model Registry          | `.opencode/config/models.json`, `router.mjs` (`fullModelId`)                                                            | Alias -> provider, model, tier (`tierOrder`), variants              |
| 3   | Provider Registry       | `.opencode/config/providers.json`, `router.mjs` (`providerEnabledBySettings`)                                           | Logical providers `gpt`/`claude`, OpenCode ids, the `blocked` list  |
| 4   | Profile Manager         | `.opencode/profiles/*.json`, `cli/config.mjs` (`use`, `provider`, `apply`), `context.mjs` (settings layers, `setLocal`) | Choosing and applying a profile, local settings                     |
| 5   | Model Router            | `router.mjs` (`candidateChain`, `resolveRole`, `resolveProfile`, `reviewIndependence`)                                  | Picks the effective model of every role                             |
| 6   | Provider Health         | `health.mjs`, `classify.mjs`, `record.mjs`                                                                              | Error classification, circuit breaker, cooldown                     |
| 7   | Fallback Manager        | `supervisor.mjs` (attempt loop), `router.mjs` (provider exclusion within a task), `apply.mjs`                           | Retry, switch, limits, pause                                        |
| 8   | Session Recovery        | `supervisor.mjs` (`resumeSession`, `markStep`, `continuePrompt`), `state.mjs` (`session.json`)                          | Continues the same session without repeating completed work         |
| 9   | Configuration Validator | `registry.mjs` (`validateRegistry`), `cli/inspect.mjs` (`validate`), `doctor.mjs`                                       | Checks registries, roles, profiles, the OpenCode version            |
| 10  | Logging                 | `state.mjs` (`logEvent`), `redact.mjs`, `fsutil.mjs` (`appendLine`)                                                     | JSONL log with secret redaction and rotation                        |
| 11  | CLI Manager             | `scripts/ai/ai-agent.mjs`, `cli/*`, `install.mjs`, `opencode.mjs`, `server.mjs`                                         | Commands, modes `lite`/`supervised`, OpenCode launch, installation  |

Separate from the 11 components:

- the plugin `.opencode/plugins/ai-agent-manager.js` imports `scripts/ai/lib/*` and writes failures of interactive sessions into the same state;
- the adapter of the OpenCode version `scripts/ai/lib/adapter/` (see below).

Parts added in v0.2.0, also outside the 11 components:

| Part            | Files                                                                                                                                                                | What it does                                                                                                                                 |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Localization    | `scripts/ai/lib/i18n/index.mjs`, `scripts/ai/lib/i18n/catalog/<area>.mjs`                                                                                            | `languageOf(ctx)` and `t(ctx, key, params)`: command texts in Ukrainian and English                                                          |
| Overrides       | `scripts/ai/lib/overrides.mjs`, `scripts/ai/lib/config-store.mjs`, `scripts/ai/lib/cli/settings.mjs`                                                                 | The `overrides` block of `local.json`, the command `ai-agent config`                                                                         |
| Analytics       | `scripts/ai/lib/outcomes.mjs`, `scripts/ai/lib/ledger.mjs`, `scripts/ai/lib/analytics.mjs`, `scripts/ai/lib/cli/task.mjs`, `scripts/ai/lib/cli/analytics.mjs`        | The outcome ledger `outcomes.jsonl`, the `task` commands, success rates per model, agent or provider ([analytics.md](analytics.md))          |
| AI Advisor      | `scripts/ai/lib/advisor/{recommend,simulate,payload,model,answer,proposals,apply,index}.mjs`, `scripts/ai/lib/cli/advisor.mjs`, `scripts/ai/lib/web/advisor-api.mjs` | Deterministic recommendations and the simulator; the optional AI call; proposals with preview, apply and rollback ([advisor.md](advisor.md)) |
| Web panel       | `scripts/ai/lib/web/{server,api,ports,runtime,open}.mjs`, `scripts/ai/lib/cli/web.mjs`, static files in `scripts/ai/web/public/`                                     | `node:http` serves the files and a JSON API on loopback; no npm dependencies ([web-panel.md](web-panel.md))                                  |
| Git integration | `.opencode/ai-agent-bootstrap.mjs`, `scripts/ai/lib/cli/git.mjs`                                                                                                     | The bootstrap restores the pinned version; `git status` and `git untrack` ([git-integration.md](git-integration.md))                         |

The web panel has its own catalogs `scripts/ai/web/public/i18n/en.json` and `uk.json`. The command catalogs have the areas `common`, `status`, `doctor`, `run`, `install`, `stats`, `config`, `web` and `git`; a test checks that both languages have the same keys and the same placeholders.

## Modes

The mode comes from `AI_AGENT_MODE` > `.opencode/local.json` (`mode`) > `defaults.json` (`lite`). The key `mode` is not in the list of user overrides ([configuration.md](configuration.md#settings-layers)).

| Mode             | `ai-agent run`                                               | Processes                                       |
| ---------------- | ------------------------------------------------------------ | ----------------------------------------------- |
| `lite` (default) | starts `opencode --agent <role>` with the inherited terminal | OpenCode only; the plugin records failures      |
| `supervised`     | `run -- <prompt>` starts the supervisor, `resume` continues  | OpenCode + its own `opencode serve` for the run |

`--supervised` (synonym `--headless`) and `--interactive` override the mode for one call; together they are not allowed. `run` treats an invalid value of `AI_AGENT_MODE` as `lite`, and `validate` reports an error.

## OpenCode version adapters

Everything that depends on the OpenCode version is in `scripts/ai/lib/adapter/`. The core (router, health, classify, record, state, supervisor logic) knows only normalized events and the driver interface.

| File                | Role                                                                                                                                                |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `adapter/index.mjs` | `ADAPTERS`, the choice of an adapter by the detected version (`selectAdapter`) or by the override `openCode.adapter` in settings (`resolveAdapter`) |
| `adapter/v1.mjs`    | OpenCode 1.x (`id: opencode-v1`, `supportedRange: 1.x`): configuration keys, REST routes, SSE, normalization of events and errors                   |

What `v1.mjs` contains:

- `buildConfig`: V1 keys (`enabled_providers`, `small_model`, `agent.<id>.model/variant`, `provider.<id>.options`); `default_agent` and the global `model` are not set;
- REST routes: `POST /session`, `POST /session/{id}/prompt_async`, `POST /session/{id}/abort`, `POST /session/{id}/permissions/{permissionId}`, `GET /session/{id}/message`; the stream `GET /event` (SSE);
- `normalizeEvent`: OpenCode events become the kinds `heartbeat`, `session-created`, `assistant`, `tool`, `error`, `busy`, `retry`, `idle`, `permission`, `other`;
- `toPlainError`: a flat form of the error for the classifier; `retryAfterMs` and `retryable` are not lost;
- `healthPath` (`/global/health`): the readiness path that the supervisor passes to `startServer`.

The OpenCode plugin reads events through `normalizeEvent` of the same adapter (it imports `adapter/v1.mjs` directly, without a choice by version).

The driver interface (`createDriver(client)`): `createSession`, `prompt`, `abort`, `rejectPermission`, `lastAssistantText`, `events`.

Rules:

- An unknown version (could not be read) selects the default adapter with the warning `OpenCode version unknown; using the default adapter`.
- An unsupported version: a supervised run ends `failed` with the message `... has no adapter (supported: 1.x); automatic switching is unavailable ...`. No request is sent to OpenCode.
- The manager never upgrades or downgrades OpenCode. The message advises adding an adapter. There is no adapter for OpenCode 2.x, and `lite` is no way around this: the version check refuses `apply` and a `lite` run on 2.x too (exit code 2, before any file is written), and the 1.x plugin does not load on 2.x. What still works on 2.x without an adapter: project `AGENTS.md`, `instructions` globs, `.opencode/agents/*.md` and the configuration written by `ai-agent apply --force`. The measurements are in [opencode-compatibility.md](opencode-compatibility.md).
- A `lite` run reads the OpenCode version live (it does not trust the cache of `opencode-version.json`), so a changed OpenCode is noticed at once.
- The server module `server.mjs` refuses a readiness route that answers with a web page instead of JSON (the answer of OpenCode 2.x), and the supervised start ends with an error.
- Only supervised runs choose the adapter. `apply`, `use`, `install` and a `lite` run generate the configuration with the default adapter (`opencode-v1`); a version other than 1.x is stopped by the version check (see [commands.md](commands.md)).

### How to add an adapter for another OpenCode generation

1. Create `scripts/ai/lib/adapter/<name>.mjs` with the exports `id`, `supportedRange`, `supports(version)`, `buildConfig({ registry, settings, resolution })`, `createDriver(client)` and, if needed, `normalizeEvent`, `toPlainError`. A sample: `adapter/v1.mjs`.
2. Import the file in `adapter/index.mjs` and add it to the `ADAPTERS` array. Add `healthPath` too if the readiness path is different.
3. Add tests following `tests/ai/adapter-modes.test.mjs` (choice by version, event normalization, an error for a non-1.x version).
4. Check against the real OpenCode of this version (`tests/ai/integration.test.mjs`) and update [verification.md](uk/verification.md) (Ukrainian); raise the range `openCode.testedMajor`/`testedMinorMax` in `defaults.json` separately.

## Supervised mode server

This is the plain `opencode serve`, which the supervisor starts only in supervised runs:

- it listens on `127.0.0.1` on a free port (`openCode.serverHostname` or `AI_OPENCODE_SERVER_HOST` must be loopback; otherwise the run is rejected, except with `AI_OPENCODE_ALLOW_REMOTE_BIND=1`: this is for tests only, not for shared settings; `validate` warns about a non-loopback address); the client connects to the same address as the bind;
- the password is random for every run (`OPENCODE_SERVER_PASSWORD`), passed through `WSLENV` in WSL;
- start: the readiness path comes from the adapter (`healthPath`), the wait is up to `openCode.startupSeconds`; if the time runs out, the process ended earlier or a foreign process answered on the port, the child process is stopped (in WSL also `pkill`) before the error is thrown;
- the SSE event stream must be open before the prompt is sent;
- it stops at the end of the run; in WSL additionally `pkill -f "opencode serve --port <port>"` for exactly this port;
- there is no other port, Docker, service, daemon or new dependency; nothing runs in the background between runs.

The delay of the first start (70-150 s, once per clone) is caused by OpenCode: it installs `@opencode-ai/plugin` into `.opencode/`. The supervisor waits for readiness up to `openCode.startupSeconds` (240 s).

The web panel is a separate optional process of its own and is not part of this server ([web-panel.md](web-panel.md)).

## Data flow

```text
 .opencode/config/*.json  +  .opencode/profiles/*.json  +  .opencode/agents/*.md
                         |
                         v
                 loadRegistry + validateRegistry
                         |
 overrides > env AI_* > local.json > defaults.json > built-in   (resolveSettings)
                         |
                         v
   state.json (provider state) --> resolveProfile (Model Router)
                         |                 |
                         |                 v
                         |        configured and effective profile, model of every role
                         |                 |
                         |                 v
                         |        buildOpenCodeConfig --> .opencode/opencode.jsonc (overlay)
                         |                              --> opencode.jsonc (default profile)
                         |
   supervised mode (ai-agent run -- <prompt>):
        opencode serve (127.0.0.1, free port, password)
              |   adapter driver: prompt_async (agent, model, variant), abort, reject permission
              |   SSE /event --> normalizeEvent --> normalized events
              v
        classifyError --> recordProviderFailure --> state.json + log.jsonl
              |
              +-- retry / switch --> applyConfiguration --> new overlay
              +-- continue the same session with the prompt "continue"
              +-- pause --> session.json (status paused)

   lite mode (ai-agent run, default) - the plain opencode TUI:
        plugin --> recordProviderFailure --> state.json  (switch at the next start)

   optional web panel (ai-agent web start): reads the same state files, writes only
   through the same functions as the command line (config set, use, provider, assign)
```

## Configuration layers

Manager settings (`resolveSettings` in `scripts/ai/lib/context.mjs`):

| Priority    | Source                                                                                        | In Git |
| ----------- | --------------------------------------------------------------------------------------------- | ------ |
| 1 (highest) | User overrides: the `overrides` block in `.opencode/local.json` (`config set`, the web panel) | no     |
| 2           | Environment variables `AI_*`                                                                  | -      |
| 3           | `.opencode/local.json` without the `overrides` block                                          | no     |
| 4           | `.opencode/config/defaults.json`                                                              | yes    |
| 5           | Built-in values (code)                                                                        | yes    |

Runtime state (`.opencode/runtime/*`) is never a source of settings. Layer 1 applies only to the keys of the table in [configuration.md](configuration.md#settings-layers); the locks (`AI_STATS` and `AI_WEB_ENABLED` with a false value) are not bypassed by layer 1.

Plain keys from `local.json` replace the keys from `defaults.json` as a whole (`failuresToOpen` in `local.json` replaces the whole object); the `openCode` keys are merged one level deep. `status` shows the source of changed settings (`settings source`), and `ai-agent config list` shows the source of every user-settable key.

`resolveSettings(ctx)` returns `{ settings, sources, details, locks }`. `sources` keeps the shape of v0.1.0 (top-level key to label). `details` maps every dotted key of the table to `builtin`, `defaults`, `local`, `env <NAME>` or `override`. `locks` maps a locked dotted key to a reason string.

The generated OpenCode configuration:

| File                       | In Git | Content                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| -------------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `opencode.jsonc` (root)    | yes    | The default profile from `defaults.json` with all providers alive; marked with `ai-agent-manager:generated` in the first line; a file without the marker is not overwritten by the manager. Written only by `install` and `apply`; `use`, `provider` and supervised runs (`writeRoot: false`) do not touch it (`unit`, `apply.test.mjs`: "writeRoot false leaves the tracked root file alone"). Note: the pre-check of an interactive `run` in `cli/run.mjs` calls `applyConfiguration` without `writeRoot: false`, so by the current code (not run) it can also rewrite the root file if its content changed |
| `.opencode/opencode.jsonc` | no     | Overlay: the profile of this computer and the actual assignments with provider state taken into account. A file without the marker in the first line is not overwritten, and `apply`, `run` and a supervised run stop with an error ("cannot be enforced") in that case: otherwise the profile limits would not be valid (`unit`, `apply.test.mjs`: "a foreign overlay is never overwritten and blocks the run ...")                                                                                                                                                                                          |

The merge order of OpenCode itself (checked on 1.18.3, source `real`): global configuration < `opencode.jsonc` of the project < `.opencode/opencode.jsonc`; for the field `description` the agent `.md` files have higher priority. Details: [verification.md](uk/verification.md) (Ukrainian).

The manager and OpenCode read different things. `AI_*` variables are parameters of the manager, not OpenCode settings.

## Configured and effective profile

The state keeps both values apart:

- `configuredProfile`: the profile from settings (`hybrid` by default).
- `effectiveProfile`: the profile that actually applies now. It equals the configured one while all allowed providers are usable. If only one is usable, it is `<provider>-only` (for example `gpt-only` with a configured `hybrid`). If none is, it is `paused`.

Automatic switching changes only `.opencode/runtime/state.json` and the ignored overlay. Repository files (profiles, registries, the root `opencode.jsonc`) do not change. `status` shows both profiles.

## Why V1 keys

The installed OpenCode 1.18.3 accepts the V1 schema only (`agent`, `permission`, `provider`, `enabled_providers`). V2 keys (`agents`, `permissions`, `policies`) make the configuration invalid. The form `model#variant` is not supported in `-m`: the model and the variant are separate fields (`agent.<id>.model` and `agent.<id>.variant`; for the CLI `--variant`). So the adapter `opencode-v1` generates V1 only, and the manager checks the version before writing. Evidence: [verification.md](uk/verification.md) (Ukrainian).

What `buildConfig` of the adapter `v1.mjs` generates (called from `render.mjs`):

| Key                                             | Value                                                                                                                             |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `enabled_providers`                             | OpenCode ids of the providers allowed by the profile and not switched off by settings; replaces the array of the project (`real`) |
| `small_model`                                   | the model of the `economy` tier role of the same provider as the main role (`orchestrator`), if there is one                      |
| `agent.<id>.model`, `agent.<id>.variant`        | the effective model and the default variant of the alias (only for roles with status `ok`)                                        |
| `provider.<id>.options.timeout`, `chunkTimeout` | only if `openCode.providerTimeoutMs` or `chunkTimeoutMs` is greater than 0                                                        |

The generation sets neither `default_agent` nor a global `model`. The plain `opencode` keeps its own default agent and model; the model and the variant apply only to roles under `agent.<role>` (`unit`, `render.test.mjs`; `real`, `integration.test.mjs` scenario h). The interactive `ai-agent run` in `lite` mode starts `opencode --agent orchestrator` (or the role from `--role`).

Side effect of `enabled_providers`: while the generated files exist, the plain `opencode` in this repository sees only the providers of the profile and does not see others (`opencode`, `openrouter`, `ollama` and so on). The limit is lifted by `ai-agent uninstall --yes` or by deleting the generated `opencode.jsonc` files (the root one and `.opencode/opencode.jsonc`).

## Candidate chain

For every role the router builds a chain of aliases (`candidateChain`) and takes the first whose provider and model are available:

1. The main alias of the profile (or the alias from `escalation` if the role is in `--escalate`).
2. Sibling aliases of the same provider and the same tier, in the order of `models.json` (in the seed file these are `gpt-economy` and `gpt-mini`).
3. The same tier at another allowed provider (if `fallback.crossProvider`).
4. Lower tiers of the same provider (if `fallback.downgrade`).
5. Lower tiers of other allowed providers (if both flags).

A stronger tier is never taken. The table of chains and the reason for the order: [models-and-profiles.md](models-and-profiles.md#fallback-order). The chain is cut to `allowedProviders` of the profile. An example for `gpt-strong` in `hybrid`: `gpt-strong`, `claude-strong`, `gpt-standard`, `gpt-economy`, `claude-standard`, `claude-economy`. If a provider is switched off by settings, is open or has already failed in this task, its candidates are skipped. A model marked unavailable (the error `model_unavailable`, valid for 1 hour) is skipped too; after that the other candidates of the same provider move to the front of the queue, so a lower tier of the same provider is tried first and another provider after it. If no candidate fits, the role has status `paused`.

The router function can skip models that are not in the list of `opencode models`, but the CLI commands do not pass this list into the choice of roles. A missing model is shown by `ai-agent models --check` and `ai-agent doctor`; they only report and do not change assignments.

## Circuit breaker

| State       | Condition of entry                                                                                                       | What happens                                                              |
| ----------- | ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------- |
| `closed`    | initial; after a successful request                                                                                      | the provider is available, the failure counter is reset                   |
| `open`      | the number of consecutive failures reached the threshold of the class (or a failure in `half_open`, or a forced opening) | no requests are sent until the cooldown ends                              |
| `half_open` | the cooldown ended                                                                                                       | the next real request is the probe; success closes, a failure opens again |

There are no artificial paid probes. With `AI_AUTO_RECOVERY=false` (`autoRecovery: false`) a provider with a recorded state other than `closed` stays unavailable after the cooldown until it is returned with `ai-agent provider enable <gpt|claude>` (it also resets its health state). Thresholds and cooldowns: [failover-and-recovery.md](uk/failover-and-recovery.md) (Ukrainian).

## What is in Git and what is not

| Category                                | Files                                                                                                                                                                                                        |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Tracked                                 | `.opencode/config/*`, `.opencode/profiles/*`, `.opencode/agents/*`, `.opencode/plugins/*`, `opencode.jsonc`, `scripts/ai/**`, `tests/ai/**`, `docs/**`, the block in `.gitignore`, scripts in `package.json` |
| Ignored (managed block of `.gitignore`) | `.opencode/runtime/`, `.opencode/local.json`, `.opencode/opencode.jsonc`, `.opencode/node_modules/`, `.opencode/package.json`, `.opencode/package-lock.json`, `.opencode/bun.lock*`, `.opencode/.gitignore`  |

In a host project in `pinned` mode the engine (`scripts/ai/**`, `.opencode/plugins/ai-agent-manager.js`) and the generated files are ignored by Git, while the lock file, the bootstrap and the own settings are tracked; the table of file classes: [git-integration.md](git-integration.md#file-classes).

State between sessions is kept only in `.opencode/runtime/`; writes are atomic (a temporary file and a rename) under a lock file with detection of a stale lock. This allows several sessions and sub-agents to write at the same time.

## Agent slots and stale entries

Active agents and the queue are kept in `.opencode/runtime/slots.json` (file leases in `leases.json`). An entry records the pid and the operating system of the process that wrote it and the time of its last activity (the heartbeat).

- An entry is stale when its heartbeat is older than `staleSeconds` (the built-in default is 14400 seconds, 4 hours). Besides, when the entry was written on the same operating system as the reader, it is stale as soon as its pid is dead.
- An entry written by another operating system is removed only by age. This is the case when Windows and WSL work on one project: a Windows process cannot check a pid of WSL, and the other way round.
- The heartbeat is refreshed by assistant messages and tool events of the session (and of its sub-agents).
- A slot is released when the session goes idle, when a delegated `task` call ends as `completed` or `error`, and when the session is deleted. The leases of the session are released at the same moments.
- To clear the state by hand, for example after a crash, run `node scripts/ai/ai-agent.mjs slots clear --yes`. Without `--yes` the command returns 2 and deletes nothing ([commands.md](commands.md)).

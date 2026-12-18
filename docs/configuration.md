# Configuration

Українська: [uk/configuration.md](uk/configuration.md)

## Settings layers

Every key is resolved from these layers. A later layer wins over an earlier one:

1. Built-in values (the code).
2. Project defaults `.opencode/config/defaults.json` (tracked by Git).
3. `.opencode/local.json` without its `overrides` block (this computer, ignored by Git; written by `use`, `provider` and `assign`).
4. Environment variables `AI_*`.
5. User overrides: the `overrides` block of `.opencode/local.json`. It is written only by `ai-agent config set` and by the web panel.
6. Runtime state (`.opencode/runtime/*`) is never a source of settings.

Layers 2 to 4 keep the order of v0.1.0. Layer 5 exists only for the keys in the table below, so a `local.json` of v0.1.0 cannot change its meaning. `use`, `provider` and `assign` still write the top level of `local.json` (layer 3). The panel calls the same functions for them and shows when an environment variable wins.

| Key (dotted)               | ENV                            | Type, range               | Built-in    |
| -------------------------- | ------------------------------ | ------------------------- | ----------- |
| `language`                 | `AI_LANG`                      | `auto`, `en`, `uk`        | `auto`      |
| `maxAgents`                | `AI_MAX_AGENTS`                | integer 1-10              | 5           |
| `agentQueueSeconds`        | `AI_AGENT_QUEUE_SECONDS`       | integer 0-3600            | 300         |
| `fileLeases`               | `AI_FILE_LEASES`               | bool                      | true        |
| `leaseSeconds`             | `AI_LEASE_SECONDS`             | integer 10-86400          | 900         |
| `autoFallback`             | `AI_AUTO_FALLBACK`             | bool                      | true        |
| `autoRecovery`             | `AI_AUTO_RECOVERY`             | bool                      | true        |
| `stats.enabled`            | `AI_STATS`                     | bool                      | **true**    |
| `stats.retentionDays`      | `AI_STATS_RETENTION_DAYS`      | integer 1-3650            | 30          |
| `stats.maxMegabytes`       | `AI_STATS_MAX_MB`              | number 0.1-500            | 5           |
| `web.enabled`              | `AI_WEB_ENABLED`               | bool                      | false       |
| `web.host`                 | `AI_WEB_HOST`                  | loopback address only     | `127.0.0.1` |
| `web.port`                 | `AI_WEB_PORT`                  | integer 0-65535           | 8095        |
| `web.autoPort`             | `AI_WEB_AUTO_PORT`             | bool                      | true        |
| `analytics.enabled`        | `AI_ANALYTICS`                 | bool                      | true        |
| `advisor.enabled`          | `AI_ADVISOR_ENABLED`           | bool                      | **false**   |
| `advisor.model`            | `AI_ADVISOR_MODEL`             | `provider/model` or empty | empty       |
| `advisor.projectProviders` | `AI_ADVISOR_PROJECT_PROVIDERS` | bool                      | **false**   |

`analytics.enabled` switches the task analytics ([analytics.md](analytics.md)); it only reads existing records, and it needs `stats.enabled`. `advisor.enabled` switches the optional AI Advisor ([advisor.md](advisor.md)), which needs `analytics.enabled` too. `advisor.model` is the model of the advisor in the form `provider/model`; the model must be listed by OpenCode and allowed by the active profile, and an invalid id is refused by `config set`. `advisor.projectProviders` is off by default: the advisor then uses only the providers of your own OpenCode setup. When it is on, provider entries that only the project's OpenCode files define are passed to the advisor, and only those that pass the checks listed in [advisor.md](advisor.md#what-is-sent-to-the-model) (references instead of literal keys, no `npm` or `api` field, a safe `baseURL`). A false `AI_ADVISOR_PROJECT_PROVIDERS` does not lock the key: it only gives the value `false` at the environment layer. Switching analytics or the advisor off never touches the manager, fallback, profiles or the collection of statistics.

`web.host` has no override: it comes from the built-in value, the defaults, the local file or the environment, and a non-loopback value is refused when the panel starts.

`stats.enabled` in `defaults.json` is ignored in v0.2.0 (the seed of v0.1.0 carried `false` as a placeholder that no file could change). The built-in value is `true`, and the seed file no longer contains the key.

### Where a value comes from

`ai-agent config list` prints every key of the table with its value and source. The source is one of `builtin`, `defaults`, `local`, `env <NAME>` or `override`. A locked key is marked `(locked)`. `ai-agent status` prints the source of the main settings in the line `settings source`.

```powershell
node scripts/ai/ai-agent.mjs config list
node scripts/ai/ai-agent.mjs config set maxAgents 3
node scripts/ai/ai-agent.mjs config reset maxAgents --yes
```

`config reset` removes only the `overrides` block entries and needs `--yes`. The full syntax is in [commands.md](commands.md#config).

## Locks

The panel and `config set` cannot bypass these locks:

- `AI_STATS` set to a false value locks `stats.enabled` off. `AI_WEB_ENABLED` set to a false value locks `web.enabled` off. `AI_ANALYTICS` and `AI_ADVISOR_ENABLED` set to a false value lock `analytics.enabled` and `advisor.enabled` off. A lock only blocks switching on; the key can still be switched off.
- Provider permissions (`AI_DISABLED_PROVIDERS`, `AI_<NAME>_ENABLED`, `disabledProviders`) are not overridable and cannot be widened by the panel. The panel can only call `provider disable|enable` with the same checks as the command line.
- Profile permissions: `use` and `assign` keep their validation.

## Environment variables

The manager does not read `.env` files. [.env.example](../.env.example) is a template: copy the lines you need into your shell profile, direnv or CI settings.

Rules:

- Booleans: `1`, `true`, `yes`, `on` (any case) mean true. Any other non-empty value means false. An empty variable is ignored.
- Integer variables accept whole numbers only. A value that is invalid or out of range is rejected by `validate`; at run time the manager falls back to the default.
- No variable holds a secret.

| Variable                        | Setting                    | Default                  | Accepted values                     | Meaning                                                                                                                                    |
| ------------------------------- | -------------------------- | ------------------------ | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `AI_AGENT_MODE`                 | `mode`                     | `lite`                   | `lite`, `supervised`                | Run mode. See the README.                                                                                                                  |
| `AI_PROFILE`                    | `profile`                  | `hybrid`                 | profile id                          | Active profile.                                                                                                                            |
| `AI_ROLE_OVERRIDES`             | `roleOverrides`            | none                     | `role=alias,role=alias`             | Manual alias per role. The profile must allow the alias provider.                                                                          |
| `AI_LANG`                       | `language`                 | `auto`                   | `auto`, `en`, `uk`                  | Language of command output and of the web panel. See [Language](#language).                                                                |
| `AI_MAX_AGENTS`                 | `maxAgents`                | `5`                      | integer 1-10                        | Active agents of all OpenCode processes of the repository, including the coordinator.                                                      |
| `AI_AGENT_QUEUE_SECONDS`        | `agentQueueSeconds`        | `300`                    | integer 0-3600                      | How long a sub-agent waits for a slot.                                                                                                     |
| `AI_FILE_LEASES`                | `fileLeases`               | `true`                   | boolean                             | Per-file locks for `edit`, `write`, `apply_patch`. Not `bash`.                                                                             |
| `AI_LEASE_SECONDS`              | `leaseSeconds`             | `900`                    | integer 10-86400                    | Lease lifetime without activity.                                                                                                           |
| `AI_STATS`                      | `stats.enabled`            | on                       | boolean                             | Statistics. On by default; `AI_STATS=0` switches them off and locks the key.                                                               |
| `AI_STATS_RETENTION_DAYS`       | `stats.retentionDays`      | `30`                     | integer 1-3650                      | Age limit of records.                                                                                                                      |
| `AI_STATS_MAX_MB`               | `stats.maxMegabytes`       | `5`                      | number 0.1-500                      | Size limit of the statistics file.                                                                                                         |
| `AI_WEB_ENABLED`                | `web.enabled`              | off                      | boolean                             | Web panel. A false value locks the key off.                                                                                                |
| `AI_WEB_HOST`                   | `web.host`                 | `127.0.0.1`              | loopback address                    | Address of the panel. A non-loopback value is refused at start.                                                                            |
| `AI_WEB_PORT`                   | `web.port`                 | `8095`                   | integer 0-65535                     | Preferred port. `0` means any free port.                                                                                                   |
| `AI_WEB_AUTO_PORT`              | `web.autoPort`             | `true`                   | boolean                             | Try the next ports (at most 20 more) when `web.port` is busy.                                                                              |
| `AI_ANALYTICS`                  | `analytics.enabled`        | on                       | boolean                             | Task analytics. On by default; a false value switches them off and locks the key.                                                          |
| `AI_ADVISOR_ENABLED`            | `advisor.enabled`          | off                      | boolean                             | The optional AI Advisor. A false value locks the key off.                                                                                  |
| `AI_ADVISOR_MODEL`              | `advisor.model`            | empty                    | `provider/model`                    | Model of the advisor. It must be listed by OpenCode and allowed by the active profile.                                                     |
| `AI_ADVISOR_PROJECT_PROVIDERS`  | `advisor.projectProviders` | off                      | boolean                             | Let the advisor use provider entries defined only in the project's OpenCode files (reference-only, see advisor.md). Does not lock the key. |
| `AI_AUTO_FALLBACK`              | `autoFallback`             | `true`                   | boolean                             | `false`: no automatic switch to another provider; the run ends as `failed`.                                                                |
| `AI_AUTO_RECOVERY`              | `autoRecovery`             | `true`                   | boolean                             | `false`: a failed provider returns only after `ai-agent provider enable`.                                                                  |
| `AI_MAX_RETRIES`                | `maxRetries`               | `2`                      | integer 0-10                        | Provider switches allowed for one task.                                                                                                    |
| `AI_PROVIDER_COOLDOWN_SECONDS`  | `providerCooldownSeconds`  | `300`                    | number 0-604800                     | Default time a failed provider stays out of use.                                                                                           |
| `AI_DISABLED_PROVIDERS`         | `disabledProviders`        | none                     | comma-separated provider keys       | Providers switched off on this computer.                                                                                                   |
| `AI_OPENAI_ENABLED`             | `disabledProviders`        | enabled                  | boolean                             | Switches the `gpt` provider. Name comes from `enabledEnv` in `providers.json`.                                                             |
| `AI_ANTHROPIC_ENABLED`          | `disabledProviders`        | enabled                  | boolean                             | Switches the `claude` provider. Same mechanism.                                                                                            |
| `AI_OPENCODE_BIN`               | `openCode.bin`             | empty                    | path, `.mjs`/`.cjs`/`.js`, or `wsl` | OpenCode executable. Empty: `opencode` from `PATH`.                                                                                        |
| `AI_OPENCODE_WSL_DISTRO`        | `openCode.wslDistro`       | empty                    | distribution name                   | WSL distribution (Windows).                                                                                                                |
| `AI_OPENCODE_SERVER_HOST`       | `openCode.serverHostname`  | `127.0.0.1`              | loopback host                       | Host of the supervised server. A non-loopback value gives a warning and is refused at start.                                               |
| `AI_OPENCODE_ALLOW_REMOTE_BIND` | none                       | unset                    | `1`                                 | Test only. Allows a non-loopback server host.                                                                                              |
| `AI_AGENT_ROOT`                 | none                       | search upward            | directory                           | Project root. Otherwise the manager looks upward from the current directory for `.opencode/config/defaults.json`.                          |
| `AI_AGENT_CACHE`                | none                       | per-user cache of the OS | directory                           | Cache of manager clones, read by the bootstrap `.opencode/ai-agent-bootstrap.mjs` (folder `<cache>/<commit>`).                             |
| `AI_AGENT_SUPERVISED`           | none                       | unset                    | `1`                                 | Internal. Set by the manager inside its own OpenCode server. Do not set it.                                                                |
| `AI_INTEGRATION`                | none                       | unset                    | `1`                                 | Test only. Runs the integration tests against a real OpenCode.                                                                             |
| `AI_INTEGRATION_HOST`           | none                       | detected                 | address                             | Test only. Mock server address as seen from OpenCode.                                                                                      |
| `AI_INTEGRATION_DISTRO`         | none                       | `Debian`                 | WSL distribution                    | Test only.                                                                                                                                 |
| `AI_INTEGRATION_DEPS`           | none                       | cache                    | directory                           | Test only. Prepared `node_modules` of the plugin.                                                                                          |
| `AI_INTEGRATION_KEEP`           | none                       | unset                    | `1`                                 | Test only. Keep the temporary repository.                                                                                                  |

## Language

The manager and the web panel have two languages: `en` (default) and `uk`. The language of command output is resolved in this order:

1. `AI_LANG`.
2. The override `language` (`ai-agent config set language uk`), unless it is `auto`.
3. `LC_ALL`, `LC_MESSAGES`, `LANG`: a value that starts with `uk` selects Ukrainian.
4. `en`.

Never translated: `--json` output, field names, environment variable names, command names, file names and the log lines in `.opencode/runtime`. A message that has no Ukrainian text falls back to English.

The web panel keeps its own choice in the browser (`localStorage`). The first value is the override `language` when it is not `auto`, otherwise the language of the browser. The header of the panel has a switch English / Українська.

## Keys of `local.json` and `defaults.json`

All keys of `defaults.json` can be overridden in `local.json`, except `stats.enabled`, which `defaults.json` does not carry.

| Key                                                            | Default                 | Meaning                                                                                                                                    |
| -------------------------------------------------------------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `standardVersion`                                              | `1.1.0`                 | Version of the configuration format. Separate from the release version.                                                                    |
| `profile`                                                      | `hybrid`                | Active profile.                                                                                                                            |
| `mode`                                                         | `lite`                  | `lite` or `supervised`.                                                                                                                    |
| `language`                                                     | `auto`                  | `auto`, `en` or `uk`.                                                                                                                      |
| `autoFallback`, `autoRecovery`                                 | `true`                  | See the variables above.                                                                                                                   |
| `continuationNotes`                                            | `[]`                    | File names in the project root that the recovery prompt tells the agent to read.                                                           |
| `disabledProviders`                                            | `[]`                    | Provider keys switched off.                                                                                                                |
| `roleOverrides`                                                | `{}`                    | Role to alias map.                                                                                                                         |
| `maxAgents`, `agentQueueSeconds`                               | `5`, `300`              | Agent limit and queue time.                                                                                                                |
| `fileLeases`, `leaseSeconds`                                   | `true`, `900`           | File leases.                                                                                                                               |
| `stats.retentionDays`, `stats.maxMegabytes`                    | `30`, `5`               | Statistics limits.                                                                                                                         |
| `web.enabled`, `web.host`                                      | `false`, `127.0.0.1`    | Web panel switch and address.                                                                                                              |
| `web.port`, `web.autoPort`                                     | `8095`, `true`          | Web panel port and the search for a free one.                                                                                              |
| `analytics.enabled`                                            | `true`                  | Task analytics. Built-in value; the seed `defaults.json` does not carry the key.                                                           |
| `advisor.enabled`, `advisor.model`, `advisor.projectProviders` | `false`, empty, `false` | The optional AI Advisor, its model and the use of project provider entries. Built-in values; the seed `defaults.json` does not carry them. |
| `maxRetries`                                                   | `2`                     | Provider switches per task.                                                                                                                |
| `providerCooldownSeconds`                                      | `300`                   | Default cooldown of a failed provider.                                                                                                     |
| `authCooldownSeconds`                                          | `3600`                  | Cooldown after an authentication failure.                                                                                                  |
| `failuresToOpen`                                               | per class               | Failures per class (`quota`, `auth`, `rate_limit`, `network`, `timeout`, `server`) before the provider is marked unavailable.              |
| `openCode.testedMajor`, `testedMinorMax`                       | `1`, `18`               | Tested OpenCode range. A newer minor version gives a warning.                                                                              |
| `openCode.bin`, `wslDistro`                                    | empty                   | How to start OpenCode. Not read from the shared defaults.                                                                                  |
| `openCode.serverHostname`                                      | `127.0.0.1`             | Loopback host of the supervised server.                                                                                                    |
| `openCode.providerTimeoutMs`, `chunkTimeoutMs`                 | `0`                     | Provider timeouts. `0` means not set.                                                                                                      |
| `openCode.startupSeconds`                                      | `240`                   | Time to wait for the server to start.                                                                                                      |
| `openCode.stallSeconds`                                        | `300`                   | Silent time before a run is treated as stalled.                                                                                            |
| `openCode.toolStallSeconds`                                    | `1800`                  | The same while a tool runs.                                                                                                                |
| `openCode.adapter`                                             | empty                   | Adapter id. Empty: detected from the OpenCode version.                                                                                     |

## Registry files

| File                              | Holds                                                                                                                         |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `.opencode/config/providers.json` | Logical providers (`opencode` id, `family`, `login`, optional `enabledEnv`) and the `blocked` list.                           |
| `.opencode/config/models.json`    | Aliases: `provider`, `model`, `tier`, `variants`, `defaultVariant`. The only place to change a model.                         |
| `.opencode/config/agents.json`    | Roles: `name`, `description`, `mode`, `active`, `preset`, `effort`, `duties`, `tools`.                                        |
| `.opencode/profiles/<id>.json`    | `allowedProviders`, `failover` (`switch` or `pause`), `fallback`, `independentReview`, `roles` (role to alias), `escalation`. |
| `.opencode/agents/<id>.md`        | Role instructions and permissions. They never name a model.                                                                   |

After a change run `ai-agent validate`, then `ai-agent models --check` to compare aliases with `opencode models`. More about aliases and profiles: [models-and-profiles.md](models-and-profiles.md).

## Add a provider

1. Add an entry to `.opencode/config/providers.json`. The key is the logical name; `opencode` is the provider id in OpenCode. Add `enabledEnv` if you want a switch such as `AI_<NAME>_ENABLED` (letters and digits only).
2. Log in with `opencode providers login <id>`.
3. Add aliases for it in `.opencode/config/models.json` with that provider key.
4. Add the key to `allowedProviders` of a profile and map roles to the new aliases.
5. Run `ai-agent validate`, `ai-agent models --check` and `ai-agent apply`.

A provider in the `blocked` list is never enabled by the manager. Remove it from the list only by an explicit decision.

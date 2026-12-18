# Configuration

## Precedence

Settings come from three sources. A later one in this list wins:

1. `.opencode/config/defaults.json`: shared defaults, committed.
2. `.opencode/local.json`: this computer, not committed. Written by `use`, `provider` and `assign`.
3. Environment variables `AI_*`.

So environment variables override `local.json`, and `local.json` overrides `defaults.json`. `ai-agent status` shows the source of the main settings.

Rules:

- Statistics are enabled only by `AI_STATS=1`. A file never enables them.
- The manager does not read `.env` files. [.env.example](../.env.example) is a template: copy the lines you need into your shell profile, direnv or CI settings.
- Booleans: `1`, `true`, `yes`, `on` (any case) mean true. Any other non-empty value means false. An empty variable is ignored.
- Integer variables accept whole numbers only. A value that is invalid or out of range is rejected by `validate`; at run time the manager falls back to the default.
- A web panel is expected to keep environment variables as the default source and to store separate user overrides. It is not implemented.

## Environment variables

| Variable                        | Setting                   | Default       | Accepted values                     | Meaning                                                                                                           |
| ------------------------------- | ------------------------- | ------------- | ----------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `AI_AGENT_MODE`                 | `mode`                    | `lite`        | `lite`, `supervised`                | Run mode. See the README.                                                                                         |
| `AI_PROFILE`                    | `profile`                 | `hybrid`      | profile id                          | Active profile.                                                                                                   |
| `AI_ROLE_OVERRIDES`             | `roleOverrides`           | none          | `role=alias,role=alias`             | Manual alias per role. The profile must allow the alias provider.                                                 |
| `AI_MAX_AGENTS`                 | `maxAgents`               | `5`           | integer 1-10                        | Active agents of all OpenCode processes of the repository, including the coordinator.                             |
| `AI_AGENT_QUEUE_SECONDS`        | `agentQueueSeconds`       | `300`         | integer 0-3600                      | How long a sub-agent waits for a slot.                                                                            |
| `AI_FILE_LEASES`                | `fileLeases`              | `true`        | boolean                             | Per-file locks for `edit`, `write`, `apply_patch`. Not `bash`.                                                    |
| `AI_LEASE_SECONDS`              | `leaseSeconds`            | `900`         | integer 10-86400                    | Lease lifetime without activity.                                                                                  |
| `AI_STATS`                      | `stats.enabled`           | off           | boolean                             | Turns statistics on. The only switch.                                                                             |
| `AI_STATS_RETENTION_DAYS`       | `stats.retentionDays`     | `30`          | integer 1-3650                      | Age limit of records.                                                                                             |
| `AI_STATS_MAX_MB`               | `stats.maxMegabytes`      | `5`           | number 0.1-500                      | Size limit of the statistics file.                                                                                |
| `AI_AUTO_FALLBACK`              | `autoFallback`            | `true`        | boolean                             | `false`: no automatic switch to another provider; the run ends as `failed`.                                       |
| `AI_AUTO_RECOVERY`              | `autoRecovery`            | `true`        | boolean                             | `false`: a failed provider returns only after `ai-agent provider enable`.                                         |
| `AI_MAX_RETRIES`                | `maxRetries`              | `2`           | integer 0-10                        | Provider switches allowed for one task.                                                                           |
| `AI_PROVIDER_COOLDOWN_SECONDS`  | `providerCooldownSeconds` | `300`         | number 0-604800                     | Default time a failed provider stays out of use.                                                                  |
| `AI_DISABLED_PROVIDERS`         | `disabledProviders`       | none          | comma-separated provider keys       | Providers switched off on this computer.                                                                          |
| `AI_OPENAI_ENABLED`             | `disabledProviders`       | enabled       | boolean                             | Switches the `gpt` provider. Name comes from `enabledEnv` in `providers.json`.                                    |
| `AI_ANTHROPIC_ENABLED`          | `disabledProviders`       | enabled       | boolean                             | Switches the `claude` provider. Same mechanism.                                                                   |
| `AI_OPENCODE_BIN`               | `openCode.bin`            | empty         | path, `.mjs`/`.cjs`/`.js`, or `wsl` | OpenCode executable. Empty: `opencode` from `PATH`.                                                               |
| `AI_OPENCODE_WSL_DISTRO`        | `openCode.wslDistro`      | empty         | distribution name                   | WSL distribution (Windows).                                                                                       |
| `AI_OPENCODE_SERVER_HOST`       | `openCode.serverHostname` | `127.0.0.1`   | loopback host                       | Host of the supervised server. A non-loopback value gives a warning and is refused at start.                      |
| `AI_OPENCODE_ALLOW_REMOTE_BIND` | none                      | unset         | `1`                                 | Test only. Allows a non-loopback server host.                                                                     |
| `AI_AGENT_ROOT`                 | none                      | search upward | directory                           | Project root. Otherwise the manager looks upward from the current directory for `.opencode/config/defaults.json`. |
| `AI_AGENT_SUPERVISED`           | none                      | unset         | `1`                                 | Internal. Set by the manager inside its own OpenCode server. Do not set it.                                       |
| `AI_INTEGRATION`                | none                      | unset         | `1`                                 | Test only. Runs the integration tests against a real OpenCode.                                                    |
| `AI_INTEGRATION_HOST`           | none                      | detected      | address                             | Test only. Mock server address as seen from OpenCode.                                                             |
| `AI_INTEGRATION_DISTRO`         | none                      | `Debian`      | WSL distribution                    | Test only.                                                                                                        |
| `AI_INTEGRATION_DEPS`           | none                      | cache         | directory                           | Test only. Prepared `node_modules` of the plugin.                                                                 |
| `AI_INTEGRATION_KEEP`           | none                      | unset         | `1`                                 | Test only. Keep the temporary repository.                                                                         |

## Keys of `local.json` and `defaults.json`

All keys of `defaults.json` can be overridden in `local.json`, except `stats.enabled` (only `AI_STATS=1` enables statistics).

| Key                                            | Default       | Meaning                                                                                                                       |
| ---------------------------------------------- | ------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `standardVersion`                              | `1.1.0`       | Version of the configuration format. Separate from the release version.                                                       |
| `profile`                                      | `hybrid`      | Active profile.                                                                                                               |
| `mode`                                         | `lite`        | `lite` or `supervised`.                                                                                                       |
| `autoFallback`, `autoRecovery`                 | `true`        | See the variables above.                                                                                                      |
| `continuationNotes`                            | `[]`          | File names in the project root that the recovery prompt tells the agent to read.                                              |
| `disabledProviders`                            | `[]`          | Provider keys switched off.                                                                                                   |
| `roleOverrides`                                | `{}`          | Role to alias map.                                                                                                            |
| `maxAgents`, `agentQueueSeconds`               | `5`, `300`    | Agent limit and queue time.                                                                                                   |
| `fileLeases`, `leaseSeconds`                   | `true`, `900` | File leases.                                                                                                                  |
| `stats.retentionDays`, `stats.maxMegabytes`    | `30`, `5`     | Statistics limits.                                                                                                            |
| `maxRetries`                                   | `2`           | Provider switches per task.                                                                                                   |
| `providerCooldownSeconds`                      | `300`         | Default cooldown of a failed provider.                                                                                        |
| `authCooldownSeconds`                          | `3600`        | Cooldown after an authentication failure.                                                                                     |
| `failuresToOpen`                               | per class     | Failures per class (`quota`, `auth`, `rate_limit`, `network`, `timeout`, `server`) before the provider is marked unavailable. |
| `openCode.testedMajor`, `testedMinorMax`       | `1`, `18`     | Tested OpenCode range. A newer minor version gives a warning.                                                                 |
| `openCode.bin`, `wslDistro`                    | empty         | How to start OpenCode. Not read from the shared defaults.                                                                     |
| `openCode.serverHostname`                      | `127.0.0.1`   | Loopback host of the supervised server.                                                                                       |
| `openCode.providerTimeoutMs`, `chunkTimeoutMs` | `0`           | Provider timeouts. `0` means not set.                                                                                         |
| `openCode.startupSeconds`                      | `240`         | Time to wait for the server to start.                                                                                         |
| `openCode.stallSeconds`                        | `300`         | Silent time before a run is treated as stalled.                                                                               |
| `openCode.toolStallSeconds`                    | `1800`        | The same while a tool runs.                                                                                                   |
| `openCode.adapter`                             | empty         | Adapter id. Empty: detected from the OpenCode version.                                                                        |

## Registry files

| File                              | Holds                                                                                                                         |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `.opencode/config/providers.json` | Logical providers (`opencode` id, `family`, `login`, optional `enabledEnv`) and the `blocked` list.                           |
| `.opencode/config/models.json`    | Aliases: `provider`, `model`, `tier`, `variants`, `defaultVariant`. The only place to change a model.                         |
| `.opencode/config/agents.json`    | Roles: `name`, `description`, `mode`, `active`, `preset`, `effort`, `duties`, `tools`.                                        |
| `.opencode/profiles/<id>.json`    | `allowedProviders`, `failover` (`switch` or `pause`), `fallback`, `independentReview`, `roles` (role to alias), `escalation`. |
| `.opencode/agents/<id>.md`        | Role instructions and permissions. They never name a model.                                                                   |

After a change run `ai-agent validate`, then `ai-agent models --check` to compare aliases with `opencode models`.

## Add a provider

1. Add an entry to `.opencode/config/providers.json`. The key is the logical name; `opencode` is the provider id in OpenCode. Add `enabledEnv` if you want a switch such as `AI_<NAME>_ENABLED` (letters and digits only).
2. Log in with `opencode providers login <id>`.
3. Add aliases for it in `.opencode/config/models.json` with that provider key.
4. Add the key to `allowedProviders` of a profile and map roles to the new aliases.
5. Run `ai-agent validate`, `ai-agent models --check` and `ai-agent apply`.

A provider in the `blocked` list is never enabled by the manager. Remove it from the list only by an explicit decision.

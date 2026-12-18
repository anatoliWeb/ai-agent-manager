# Architecture

## Components

| Part         | Files                                                                           | Role                                                                                |
| ------------ | ------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Registries   | `.opencode/config/*.json`, `.opencode/profiles/*.json`, `.opencode/agents/*.md` | Data: providers, model aliases, roles, profiles, role permissions.                  |
| Settings     | `scripts/ai/lib/context.mjs`                                                    | Merges `defaults.json`, `local.json` and `AI_*` variables; validates values.        |
| Router       | `router.mjs`                                                                    | Picks the effective model alias for each role from the profile and provider health. |
| Health       | `health.mjs`, `classify.mjs`, `record.mjs`                                      | Classifies provider errors; circuit breaker and cooldown.                           |
| Supervisor   | `supervisor.mjs`, `server.mjs`                                                  | Supervised mode: own loopback `opencode serve`, retry, switch, resume.              |
| Plugin       | `.opencode/plugins/ai-agent-manager.js`                                         | Runs inside OpenCode: records failures, agent slots, file leases, statistics.       |
| Slots, stats | `slots.mjs`, `stats.mjs`                                                        | Agent limit, queue, leases; optional usage records.                                 |
| CLI          | `scripts/ai/ai-agent.mjs`, `scripts/ai/lib/cli/*`, `install.mjs`                | Commands, `doctor`, install into a project.                                         |
| Adapter      | `scripts/ai/lib/adapter/`                                                       | The only code that knows the OpenCode generation.                                   |

## Data flow

```text
registries + profile
        |
   settings (defaults < local.json < AI_*)
        |
     router  -->  generated OpenCode config (overlay and root opencode.jsonc)
        |
   OpenCode  <--  plugin (slots, leases, failure records, stats)
        |
   .opencode/runtime/ (state, session, log, slots, leases, stats)
```

In `lite` mode OpenCode runs by itself and the plugin writes failures to the state. In `supervised` mode the supervisor starts the server, sends the prompt, reads the event stream, and on a provider failure marks the provider, picks the next allowed one and continues the same session with a recovery prompt.

## Adapter isolation

`scripts/ai/lib/adapter/index.mjs` selects an adapter from the OpenCode version (or `openCode.adapter`). `v1.mjs` handles OpenCode 1.x: the generated config schema, the HTTP routes, event normalization and the description of tool calls. The rest of the engine uses only this interface. A new OpenCode generation means a new adapter file.

## Files in a project

| Path                                              | In Git   | Note                                           |
| ------------------------------------------------- | -------- | ---------------------------------------------- |
| `scripts/ai/**`, `.opencode/plugins/`             | yes      | Engine. Managed by `install`.                  |
| `.opencode/{config,profiles,agents}/**`           | yes      | Seeds; the project may edit its copy.          |
| `.opencode/ai-agent-manager.lock.json`            | yes      | Version and hashes of installed files.         |
| `.opencode/local.json`                            | no       | Settings of this computer.                     |
| `.opencode/runtime/`                              | no       | State, logs, backups.                          |
| `.opencode/opencode.jsonc`, root `opencode.jsonc` | no / yes | Generated config (root file carries a marker). |

Rules: the engine imports only `node:*` modules and its own files, and contains no project or vendor names (`tests/ai/portability.test.mjs`). More detail in Ukrainian: [uk/architecture.md](uk/architecture.md).

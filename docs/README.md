# Documentation

English | [Українська](uk/README.md)

Every English document has a Ukrainian twin with the same headings in `docs/uk/`. English is the primary language of the repository.

## Documents

| English                                                | Ukrainian                                                    | Content                                                                                          |
| ------------------------------------------------------ | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------ |
| [installation.md](installation.md)                     | [uk/installation.md](uk/installation.md)                     | Requirements, new computer, `install`/`uninstall`, connecting a project, bootstrap, prompts      |
| [configuration.md](configuration.md)                   | [uk/configuration.md](uk/configuration.md)                   | Settings layers, every `AI_*` variable, language, locks, registries                              |
| [updating.md](updating.md)                             | [uk/updating.md](uk/updating.md)                             | Update, migration from v0.1.0, rollback                                                          |
| [git-integration.md](git-integration.md)               | [uk/git-integration.md](uk/git-integration.md)               | `submodule`, `pinned` and `vendored` modes, file classes, bootstrap, `git untrack`               |
| [commands.md](commands.md)                             | [uk/commands.md](uk/commands.md)                             | Every `ai-agent` command, exit codes, environment variables                                      |
| [models-and-profiles.md](models-and-profiles.md)       | [uk/models-and-profiles.md](uk/models-and-profiles.md)       | Aliases, the role x profile matrix, a custom profile, the data rule                              |
| [statistics.md](statistics.md)                         | [uk/statistics.md](uk/statistics.md)                         | What is recorded, deduplication, filters, export, retention                                      |
| [analytics.md](analytics.md)                           | [uk/analytics.md](uk/analytics.md)                           | Task outcomes, success rate, minimum sample, recommendations, the simulator                      |
| [advisor.md](advisor.md)                               | [uk/advisor.md](uk/advisor.md)                               | The optional AI Advisor: model, privacy payload, proposals, apply and rollback                   |
| [web-panel.md](web-panel.md)                           | [uk/web-panel.md](uk/web-panel.md)                           | Web panel: enable, commands, port, security rules, pages                                         |
| [architecture.md](architecture.md)                     | [uk/architecture.md](uk/architecture.md)                     | Components, data flow, configuration layers                                                      |
| [troubleshooting.md](troubleshooting.md)               | [uk/troubleshooting.md](uk/troubleshooting.md)               | Typical problems and fixes                                                                       |
| [security.md](security.md)                             | [uk/security.md](uk/security.md)                             | Secrets, logs, permissions, data handling, the web panel, known limitations                      |
| [examples.md](examples.md)                             | [uk/examples.md](uk/examples.md)                             | Typical sessions with command lines                                                              |
| [opencode-compatibility.md](opencode-compatibility.md) | [uk/opencode-compatibility.md](uk/opencode-compatibility.md) | Measured support of OpenCode 1.x and 2.x, what works without an adapter, how OpenCode is started |
| [license.md](license.md)                               | [uk/license.md](uk/license.md)                               | Licence (MIT) and third-party licences                                                           |

## Documents that exist in Ukrainian only

These are long reference documents. They have no English twin yet.

- [uk/roles.md](uk/roles.md): roles, permissions, inactive roles, how to add a role.
- [uk/failover-and-recovery.md](uk/failover-and-recovery.md): error classes, circuit breaker, supervisor, recovery.
- [uk/verification.md](uk/verification.md): verified facts about OpenCode 1.18.3 and the limits of verification.
- [uk/testing.md](uk/testing.md): the full document on testing: coverage of every file, the 30 required scenarios. [testing.md](testing.md) is its short English summary (how to run the tests, what is mocked, the test files of v0.2.0).
- [uk/CHANGELOG.md](uk/CHANGELOG.md): the Ukrainian copy of the changelog and the history of the configuration format.

## Project files

- [../README.md](../README.md) and [../README.uk.md](../README.uk.md): overview in English and in Ukrainian.
- [../CHANGELOG.md](../CHANGELOG.md): release history.
- [../.env.example](../.env.example): template of the `AI_*` environment variables.
- [../prompts/INSTALL.en.md](../prompts/INSTALL.en.md), [../prompts/UPDATE.en.md](../prompts/UPDATE.en.md), [../prompts/REMOVE.en.md](../prompts/REMOVE.en.md) and the Ukrainian twins `INSTALL.uk.md`, `UPDATE.uk.md`, `REMOVE.uk.md`: instructions for an AI coding agent. The READMEs have a Quick Start with a short prompt for each.
- [../AGENTS.md](../AGENTS.md): rules for people and agents who change this repository.
- [../openspec/changes/roadmap-after-v0-1/tasks.md](../openspec/changes/roadmap-after-v0-1/tasks.md): open and planned work. OpenSpec is the only source of tasks.
- [history](history/README.md): the history of the change that built the manager.

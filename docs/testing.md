# Testing

Українська: [uk/testing.md](uk/testing.md)

This page is a short English summary. The full Ukrainian document ([uk/testing.md](uk/testing.md)) lists what every test file covers and how the 30 required scenarios map to tests.

## Run the tests

```powershell
npm test
npx eslint .
npx prettier --check .
```

- `npm test` runs `node --test tests/ai/*.test.mjs`. The unit tests use temporary copies of the registries, fake servers and fake launchers. They need no network, no account and no paid request. Tests that need Git are skipped with a message when Git is not available.
- The integration tests start a real OpenCode against a local mock provider. They run only with `AI_INTEGRATION=1`:

```powershell
$env:AI_INTEGRATION = "1"; npm run test:integration
```

`npm run test:integration` runs `tests/ai/integration.test.mjs` and `tests/ai/integration-plugin.test.mjs` one after another. `tests/ai/advisor-integration.test.mjs` is part of `npm test` and is skipped without `AI_INTEGRATION=1`; it runs the AI Advisor against a real OpenCode and a local answer server. Variables of the integration tests (`AI_INTEGRATION_HOST`, `AI_INTEGRATION_DISTRO`, `AI_INTEGRATION_DEPS`, `AI_INTEGRATION_KEEP`) are in [configuration.md](configuration.md#environment-variables).

## What is mocked

- OpenCode: a fake launcher and fake command output for `opencode models` and `opencode providers list`; a fake server for supervised runs; a local mock provider for the integration tests.
- The model of the AI Advisor: an injected function in the unit tests, a local answer server in the integration test.
- Git: the tests that need it build temporary repositories, remotes and submodules in a temporary folder.
- Not covered: real paid provider requests, native Linux and macOS, the interactive TUI (see [../README.md](../README.md#limitations)).

## Test files added in v0.2.0

| File                                                                                                           | What it covers                                                                                                                         |
| -------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `settings-layers.test.mjs`                                                                                     | Settings layers, user overrides, locks and the `config` command.                                                                       |
| `i18n.test.mjs`, `i18n-cli.test.mjs`                                                                           | Message catalogs (same keys and placeholders), language selection, Ukrainian and English command output, `--json` untranslated.        |
| `prompts.test.mjs`                                                                                             | The install, update and remove instructions: same steps in both languages, no project names or absolute paths, README links.           |
| `web-server`, `web-ports`, `web-cli`, `web-api`, `web-analytics`, `web-i18n`, `web-advisor-real` (`.test.mjs`) | The web panel: Host, Origin and token checks, ports, the `web` command, the JSON API, analytics and advisor endpoints, panel catalogs. |
| `outcomes.test.mjs`, `analytics.test.mjs`, `task-cli.test.mjs`                                                 | The outcome ledger, success rates, the `task` and `analytics` commands.                                                                |
| `recommend.test.mjs`, `simulate.test.mjs`                                                                      | Deterministic recommendations and the simulator.                                                                                       |
| `stats-view.test.mjs`                                                                                          | Statistics views, filters, JSON and CSV export.                                                                                        |
| `advisor-run`, `advisor-payload`, `advisor-model`, `advisor-apply`, `advisor-integration` (`.test.mjs`)        | The AI Advisor: gating, model choice, the allowlisted payload, isolation of the OpenCode call, proposals, apply, restore and rollback. |
| `bootstrap.test.mjs`, `clean-checkout.test.mjs`, `line-endings.test.mjs`, `pinned-security.test.mjs`           | The bootstrap, restoring a host in a fresh clone, line endings of the bootstrap, links and `core.fsmonitor` in pinned mode.            |
| `git-integration.test.mjs`, `submodule.test.mjs`                                                               | File classes, `git status`, `git untrack`, the ignore block, install modes and the submodule method.                                   |
| `uninstall-managed.test.mjs`                                                                                   | `uninstall --managed`.                                                                                                                 |

Helper modules: `helpers.mjs`, `advisor-helpers.mjs`, `analytics-fixtures.mjs`, `pinned-helpers.mjs`, `web-helpers.mjs`.

Before a commit run the checks listed in [../AGENTS.md](../AGENTS.md).

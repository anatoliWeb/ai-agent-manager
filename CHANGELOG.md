# Changelog

All notable changes are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/), and versions follow [Semantic Versioning](https://semver.org/).

## [0.2.2] - 2026-12-18

Patch release found while updating the first host project from the pinned version.

### Fixed

- The bootstrap `.opencode/ai-agent-bootstrap.mjs` passes `--with-tests` to the installer when the lock file says the host installed the tests. Before, a clean checkout of such a host lost `tests/ai/` from the lock file and from the managed `.gitignore` block, so `git status` was not clean after the bootstrap. Every clean-checkout test now asserts an empty `git status` after the bootstrap.
- `withFileLockSync` in `scripts/ai/lib/context.mjs` keeps the cause of a timeout error and no longer assigns a value that is never used (two rules of stricter host ESLint configurations).

## [0.2.1] - 2026-12-18

Patch release. No change of behaviour of the manager.

### Fixed

- The tests that are installed into a host project with `--with-tests` no longer assume files of the manager repository: `tests/ai/prompts.test.mjs` is skipped outside the manager repository, and `tests/ai/settings-layers.test.mjs` accepts a customized `defaults.json`. In v0.2.0 these two files made `node --test tests/ai/*.test.mjs` fail (15 tests) in a host that has its own `defaults.json`.

## [0.2.0] - 2026-12-18

### Added

- English and Ukrainian localization of the command line, the documentation and the web panel. The language is set by `AI_LANG` or the key `language` (`auto`, `en`, `uk`). `README.md` and `docs/` are English; `README.uk.md` and `docs/uk/` are Ukrainian.
- Statistics are on by default. `AI_STATS=0` switches them off. A record with a message id is counted once, a record may carry the task id (new group `task`), `ai-agent stats export --format json|csv` writes the data to standard output, and `stats` filters by period (`--since`, `--until`), project, agent, model, provider, session and task. See [docs/statistics.md](docs/statistics.md).
- Task outcomes and analytics: `ai-agent task begin|end|accept|reject|fail|abandon|test|review|list|show` records the explicit result of a task in `.opencode/runtime/outcomes.jsonl`, and `ai-agent analytics` shows the success rate, tokens, time, retries and failures per model, agent, provider, task type or day. A rate needs a minimum sample (5 decided tasks by default) and shows "Not enough data" below it. `analytics recommend` and `analytics simulate` are deterministic and call no AI. See [docs/analytics.md](docs/analytics.md).
- An optional AI Advisor (`ai-agent advisor analyze|recommend|propose|list|show|preview|apply|reject|rollback`), off by default. It sends only an aggregated payload to a model that OpenCode lists and the active profile allows, turns the answer into a proposal of the type `assign-role`, and applies it only after a preview and `--yes`, with a backup and a rollback. Its token use is counted apart from the task analytics. See [docs/advisor.md](docs/advisor.md).
- A local web panel: `ai-agent web start|stop|status|open`. It listens on a loopback address with an automatic free port, shows the dashboard, agents, profiles, statistics, analytics, sessions and queue, the settings and the AI Advisor, and has an English / Ukrainian switch. The chart library (MIT) is shipped with its licence notice. See [docs/web-panel.md](docs/web-panel.md).
- Settings layers with a new source, the user overrides (the `overrides` block of `.opencode/local.json`), the command `ai-agent config list|get|set|reset`, a visible source of every value and locks that `config set` and the panel cannot bypass (`AI_STATS` and `AI_WEB_ENABLED` with a false value). See [docs/configuration.md](docs/configuration.md).
- New settings and variables: `language` (`AI_LANG`), `web.enabled`, `web.host`, `web.port`, `web.autoPort` (`AI_WEB_ENABLED`, `AI_WEB_HOST`, `AI_WEB_PORT`, `AI_WEB_AUTO_PORT`), `analytics.enabled` (`AI_ANALYTICS`), `advisor.enabled` (`AI_ADVISOR_ENABLED`), `advisor.model` (`AI_ADVISOR_MODEL`) and `AI_AGENT_CACHE` for the bootstrap.
- Pinned Git integration of host projects: the field `gitMode` in the lock file, the bootstrap `.opencode/ai-agent-bootstrap.mjs`, the script `ai:prepare`, `install --git-mode vendored|pinned`, and the commands `ai-agent git status` and `ai-agent git untrack`. See [docs/git-integration.md](docs/git-integration.md).
- Git submodule as the recommended install method: when `--from` is a submodule registered in `.gitmodules`, the lock file records it in the field `submodule`, the bootstrap initialises it on a fresh clone and verifies it against the lock file, and `version`, `doctor` and `git status` show it. `scripts/ai/manifest.json` has a `compat` field (Node.js and OpenCode versions), which `ai-agent version` shows.
- `ai-agent uninstall --managed [--keep-runtime] [--export-stats <file>] [--yes]` removes the managed files that still match the lock file, the lock file, the bootstrap, the generated configuration, the manager scripts of `package.json` and the managed `.gitignore` block. Without `--yes` it prints a plan. It keeps own files, `local.json` and foreign configuration, and removes nothing from the submodule.
- Instructions for an AI coding agent with a Quick Start in both READMEs: [prompts/INSTALL.en.md](prompts/INSTALL.en.md), [prompts/UPDATE.en.md](prompts/UPDATE.en.md), [prompts/REMOVE.en.md](prompts/REMOVE.en.md) and their Ukrainian twins. They install and update the manager only from a verified, annotated release tag that is reachable from `main`, show a plan, and wait for the user's go-ahead.
- Documentation: `docs/commands.md`, `models-and-profiles.md`, `statistics.md`, `analytics.md`, `advisor.md`, `web-panel.md`, `git-integration.md`, `troubleshooting.md`, `examples.md`, `security.md`, `license.md`, and the Ukrainian twins of the English documents. `.env.example` lists the new variables.

### Changed

- `stats.enabled` is `true` by default. A value of `stats.enabled` in `defaults.json` is ignored, and the seed file no longer carries it.
- Order of sources for the keys of the table in [docs/configuration.md](docs/configuration.md#settings-layers): user overrides, `AI_*` variables, `local.json`, `defaults.json`, built-in values. The order of v0.1.0 is unchanged for every other key. `use`, `provider` and `assign` still write the top level of `local.json`.
- A project without a lock file is installed by `install --from` in `pinned` mode: the engine is restored from the pinned version and ignored by Git. The managed `.gitignore` block depends on `gitMode`.
- `scripts/ai/manifest.json` has the new groups `bootstrap` and `prompts`.

- Statistics ids: a retry id is `r:<session>:<messageId>:<attempt>`; outcome ids carry a random suffix, so two records of one kind in the same millisecond are both kept; in `stats export --format csv` a text cell that starts with `=`, `+`, `-`, `@`, a tab or a carriage return gets a leading quote; `--by model` rows use `<provider>/<model>` keys when two providers report the same model name.
- Test files and a short English summary of the tests: [docs/testing.md](docs/testing.md).

### Security

- Web panel: the documentation states the threat model. The token and the `Host` and `Origin` checks protect against other web pages and DNS rebinding, not against another operating-system account on the same computer; the panel is a single-user local tool. `web start` and `web open` are guarded by `.opencode/runtime/web.start.lock`, so concurrent starts give one panel, and `web.json` is trusted only when its host is a loopback address and its url matches host and port.
- Line endings: `install --from` adds a managed block to the host's `.gitattributes` that keeps `.opencode/ai-agent-bootstrap.mjs` on LF (a risk with `core.autocrlf`); the bootstrap compares its own checksum after CRLF is turned into LF. `uninstall --managed` removes the block.
- AI Advisor isolation: the model runs in an empty temporary folder with its own config directory, without your global OpenCode config, plugins or custom providers defined only globally, with a dedicated agent that has no tools and with the manager's `AI_*` variables dropped; credentials in the OpenCode auth store still work. `analyze` and `recommend` are refused while statistics are off (`stats-disabled`). `apply` is refused while `AI_ROLE_OVERRIDES` is set (`env-override`) and restores the backup on any failure (`apply-failed`), restoring only the role keys that the proposal changed. `list`, `show`, `reject` and `rollback` work when the advisor is off.
- Remote handling in the bootstrap and the lock file: passwords are stripped from remote addresses and hidden in messages, an ssh user name is kept, `--remote` accepts only an existing local folder or an https, ssh or scp-like address, a stale cache entry is never deleted automatically (the message names the folder), and Git runs with hooks and `core.fsmonitor` off and the `ext` transport blocked. `AI_AGENT_ALLOW_FILE_PROTOCOL=1` exists for the tests of the manager only.

### Migration

- A host of v0.1.0 stays in `vendored` mode after the update until `ai-agent git untrack --yes`. Steps: [docs/updating.md](docs/updating.md).
- Statistics are now collected by default. To keep them off, set `AI_STATS=0` before the first OpenCode start after the update.
- A `local.json` of v0.1.0 is read unchanged.
- Task analytics are on by default but show nothing until you record task outcomes with `ai-agent task`. The AI Advisor is off by default. `AI_ANALYTICS=0` switches the analytics off.
- To update through the short prompt, use [prompts/UPDATE.en.md](prompts/UPDATE.en.md). A host that uses a plain clone or vendored copies keeps working with `install --from <clone>`; the submodule is optional.

### Notes

- The licence is not chosen by the owner yet; the recommendation and the steps are in [docs/license.md](docs/license.md).
- Not verified: native Linux and macOS, the interactive TUI, real paid provider requests.
- There is no adaptive routing and no token-saving library in this release. One manager instance serves one project: there is no central panel for several projects, nothing is optimized automatically, and every recommendation is a proposal that the user confirms.

## [0.1.0] - 2026-12-18

First standalone release. The code was extracted from a private project and has no dependency on it.

### Added

- Command line `node scripts/ai/ai-agent.mjs` (`npm run ai-agent --`) with the commands `status`, `profiles`, `agents`, `models`, `providers`, `doctor`, `validate`, `use`, `provider enable|disable`, `assign`, `apply`, `install`, `uninstall`, `run`, `resume`, `mark`, `marked`, `slots`, `stats` and `version`.
- Provider-independent registries: roles (`agents.json`), model aliases (`models.json`), providers (`providers.json`) and shared settings (`defaults.json`). GPT and Claude are the seed entries.
- Role files in `.opencode/agents/` with permissions and no model names.
- Profiles `hybrid`, `gpt-only`, `claude-only`, `economy` and `quality`, with a failover rule per profile.
- Modes `lite` (default) and `supervised`. The supervised mode runs its own loopback-only `opencode serve`, switches to the other allowed provider in the same session, and supports `resume`.
- Circuit breaker, provider cooldown and error classification for provider failures.
- Agent limit (`AI_MAX_AGENTS`, default 5) with a FIFO queue, and per-file leases for `edit`, `write` and `apply_patch`.
- Optional usage statistics, enabled only by `AI_STATS=1`, with retention and size limits. Cost, prompts, responses, headers and file contents are never recorded.
- OpenCode plugin `.opencode/plugins/ai-agent-manager.js`.
- Adapter for OpenCode V1 (tested with 1.18.3), isolated in `scripts/ai/lib/adapter/`.
- `install --from <clone> --version <x.y.z>` installs the engine into another project, with a lock file, backups, `--dry-run`, `--force`, `--with-tests`, `--no-setup` and `install --rollback`.
- Documentation in English (`README.md`, `docs/`) and Ukrainian (`docs/uk/`), and `.env.example`.

### Notes

- `standardVersion` `1.1.0` in `.opencode/config/defaults.json` is the version of the configuration format. It is separate from the release version.
- Not verified: native Linux and macOS, the interactive TUI, real paid provider requests.
- Known limitations are listed in [README.md](README.md#limitations).

[0.2.2]: https://github.com/anatoliWeb/ai-agent-manager/releases/tag/v0.2.2
[0.2.1]: https://github.com/anatoliWeb/ai-agent-manager/releases/tag/v0.2.1
[0.2.0]: https://github.com/anatoliWeb/ai-agent-manager/releases/tag/v0.2.0
[0.1.0]: https://github.com/anatoliWeb/ai-agent-manager/releases/tag/v0.1.0

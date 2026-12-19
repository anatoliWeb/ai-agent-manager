# Changelog

All notable changes are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/), and versions follow [Semantic Versioning](https://semver.org/).

## [0.2.5] - 2026-12-19

### Added

- A connection indicator in the header of the web panel (an icon whose shape and colour show Live, Connecting, Reconnecting, Polling, Offline or unknown; the latency of the local server measured with a light `GET /api/health` request; a popover with the state, transport, last heartbeat, last data update and version; handling of computer sleep and wake) and an original logo with `favicon.svg`, `favicon.ico`, the header logo and the logo in both README files. It shows the state of the local panel server only, not the availability of any provider. See [docs/web-panel.md](docs/web-panel.md#connection-indicator).
- `ai-agent preflight`, run automatically before every supervised `run` and `resume`: it checks that the OpenCode runtime (for example WSL) is in the project directory, that Git, Node.js 20+, Bash and the package manager chosen by the lockfile start, and that the effective role permissions allow the safe commands and deny the dangerous ones. A failed check stops the run before any model prompt. The lists are data in `.opencode/config/preflight.json`. See [docs/commands.md](docs/commands.md#preflight).

### Fixed

- A supervised run now rejects the first permission request once and ends as a non-provider failure. Before, the run went on and the same blocked call could repeat; the provider health is not changed.
- The implementation roles (`developer`, `frontend`, `backend`, `qa`, `devops`) allow `git --version`, `node --version`, `node --test`, and the `test`, `build` and `lint` scripts of `pnpm` and `npm`; every other shell command still asks and the destructive Git commands stay denied. The coordinator may run `git --version`.

### Notes

- Runtime requirements: Git, Node.js 20+ and Bash must exist in the runtime that executes OpenCode. Under WSL that is the Linux distribution; Windows `git.exe` and `node.exe` do not count. Current pnpm needs Node.js 22.13+. See [docs/installation.md](docs/installation.md#requirements) and [docs/troubleshooting.md](docs/troubleshooting.md).
- Known limits: preflight reads the effective permissions with `opencode debug agent` and checks the tools in the runtime, but it does not prove that every later command of a task is allowed; a command outside the allow list still asks and ends a supervised run. In the native Windows launcher mode preflight only checks that the tools are found, not that they start. The coordinator asks for an independent review before it closes a task, so a run can use a reviewer agent that the prompt did not name.
- Verified: 1437 unit tests and 20 integration tests (real OpenCode with a mock provider), and a real smoke run with one coordinator and two economy subagents (profile `economy`, no escalation) in parallel on independent files, with Git, Node.js and pnpm in the child sessions, a denied `git push --force`, and all agent slots released.

## [0.2.4] - 2026-12-19

### Changed

- The seed model levels and the five profiles were rebalanced. The rule: the strong level only for architecture, security audit and independent review; the standard level for coordination, planning and implementation; the economy level for research, tests, configuration, documents and Git. In `hybrid` the strong roles are `architect`, `security` and `reviewer`, the standard roles are `orchestrator`, `planner`, `developer`, `frontend` and `backend`, and the economy roles are `researcher`, `qa`, `devops`, `documentation`, `openspec-manager` and `git-manager`. Roles per level (strong / standard / economy), before and after: `hybrid` 5/7/2 -> 3/5/6, `economy` 0/4/10 -> 0/4/10, `quality` 12/2/0 -> 6/6/2, `gpt-only` 5/7/2 -> 3/5/6, `claude-only` 5/7/2 -> 3/5/6. The role tables of all profiles are in [docs/models-and-profiles.md](docs/models-and-profiles.md).
- The alias `gpt-economy` now points to `gpt-5.6-luna` (before: `gpt-5.4-mini`). The model ids were checked with `opencode models` on 2026-12-19: `openai/gpt-5.6-luna`, `openai/gpt-5.4-mini`, `openai/gpt-6.1-terra`, `openai/gpt-6.3-astra`, `anthropic/claude-haiku-5-5`, `anthropic/claude-sonnet-5-5`, `anthropic/claude-opus-5-5`.
- The `escalation` blocks of the profiles `hybrid`, `economy`, `gpt-only` and `claude-only` are new or extended (in v0.2.3 only `economy` had one); an escalation always points to a stronger level than the role has and is used only on request (`ai-agent run --escalate ROLE`). `quality` has none.
- The fallback chain (`candidateChain`) tries a sibling alias of the same provider and the same level first, then the other provider at the same level, then a lower level, and never a stronger one. A downgrade step takes the first alias of the lower level, so `gpt-mini` is reached only from the economy level.
- `AI_MAX_AGENTS` stays at 5. The role file of the orchestrator tells it to use only as many agents as the work needs.
- Seed files that you changed are kept on update, and unmodified ones change; see [docs/updating.md](docs/updating.md#model-levels-of-v024).

### Added

- Live updates of the web panel through Server-Sent Events on the existing local server (no WebSocket, no second server, no new dependency). `GET /api/events` is protected by the panel token in the header `X-AAM-Token` plus the `Host`, `Origin` and `Sec-Fetch-Site` checks; a credential in the URL is refused with 403. It streams the events `hello`, `invalidate` (topics `agents`, `slots`, `stats`, `outcomes`, `errors`, `fallback`, `settings`, `proposals`, `session`), `resync` and `shutdown`, with a heartbeat every 15 seconds, event ids and a ring buffer of 200 events for `Last-Event-ID`. A small hub watches the runtime files that the plugin, the supervisor and the commands already write (OpenCode events reach the panel only through those files) with debounce, coalescing and a stat check every 5 seconds. `GET /api/changes` returns the topic counters for the polling fallback. The pages Dashboard, Agents, Profiles, Statistics, Analytics, Settings, Sessions and Queue and the proposals list of the AI Advisor refresh their indicators, rows and chart data in place; filters, scroll position, focus and unsaved settings are kept, charts are redrawn at most once every 5 seconds, and an event never starts a model request or `opencode models`. The header shows the connection state (Live, Reconnecting, Polling, Offline) and the time of the last update, in English and Ukrainian. The HTTP API of v0.2.3 is unchanged. See [docs/web-panel.md](docs/web-panel.md#live-updates).
- The alias `gpt-mini` (`gpt-5.4-mini`, economy level) for the roles that need the lightest GPT model (`git-manager` in the GPT profiles).
- The section "Model level and escalation" in `.opencode/agents/orchestrator.md`: the coordinator never switches a model and never moves a role up silently; it recommends a stronger model with the role, a short reason and the command `npm run ai-agent -- run --escalate <role>`, and the user confirms.
- The tests `tests/ai/profiles-tiers.test.mjs`: the levels of the five profiles, the strong level only where the rule allows it, no step up in a fallback chain, escalation only to a stronger level, the independent review of the two-provider profiles and the sibling rule.

### Notes

- There are no usage statistics yet that compare the models (the analytics print "Not enough data"), so no saving is claimed anywhere. The recommendations of the analytics and of the AI Advisor will refine the levels once there are enough decided tasks.
- OpenCode lists a price per million tokens for the Claude models (Haiku 5.5 0.1 input / 0.5 output, Sonnet 5.5 2 / 10, Opus 5.5 4 / 20); the order of the Claude levels follows it. OpenCode lists no price for the GPT models (login by OAuth), so their levels are a choice of the seed files. The manager records no cost.

## [0.2.3] - 2026-12-18

### Added

- Git mode `submodule` (`gitMode` of the lock file): the host keeps the manager as a submodule at a pinned commit and no copy of `scripts/ai/**` or `tests/ai/**`. The host tracks `.gitmodules`, the submodule pointer, the lock file, the bootstrap, a one-line plugin launcher `.opencode/plugins/ai-agent-manager.js` and its own agents, config and profiles. The root of the host is found from inside the submodule, `pinned` and `vendored` hosts migrate with `install --from <submodule> --version <x.y.z> --git-mode submodule` (dry run first, `--yes` to apply, `install --rollback` to undo), and `uninstall --managed` removes the files of this mode. See [docs/git-integration.md](docs/git-integration.md).
- The MIT licence: the file `LICENSE`, the field `license` of `package.json` and the documentation ([docs/license.md](docs/license.md)).
- [docs/opencode-compatibility.md](docs/opencode-compatibility.md): a measured matrix of OpenCode CLI 1.18.3, CLI 2.5.1 and the TUI, what works on 2.x without an adapter, and how the manager starts OpenCode.
- Outcome instructions for the coordinator in the seed role files (`task begin`, `accept`, `reject`, `fail` after the acceptance criteria are checked). The orchestrator got one narrow allow rule: `npm run ai-agent -- task *`.

### Changed

- The AI Advisor uses the providers, plugins and login of your real global OpenCode configuration, so a provider that you defined only globally works. The call still runs in an empty temporary folder and has no tools: a per-run agent with every permission and tool denied, an inline configuration with a top-level deny, MCP servers switched off by name, `OPENCODE_DISABLE_PROJECT_CONFIG=1`, and inherited `OPENCODE_*` configuration variables removed. Providers defined only by the project's OpenCode files are not passed unless the new setting `advisor.projectProviders` (`AI_ADVISOR_PROJECT_PROVIDERS`, off by default) is on; then only entries with `{env:...}` or `{file:...}` references are passed. This replaces the isolated configuration directory of v0.2.0. See [docs/advisor.md](docs/advisor.md).
- Hardening of the AI Advisor after the review and the audit:
  - the tool-less agent is verified before the request with `opencode debug agent`, and the event stream of the run is checked for tool events; a failure stops the run with `advisor-unsafe` and nothing is sent or recorded;
  - the discovery of MCP servers and the model listing fail closed: if `opencode debug config` or `opencode models` cannot be read, the run is refused with `environment-unavailable` instead of going on; an inline configuration over about 24 KB is refused with `config-too-large`;
  - project providers are opt-in (see above), and the detection of literal credentials in a project provider entry is wider (more field names, URL user names, secret query parameters, token-like values, an `npm` or `api` field is refused, and a `baseURL` that would send your stored login to another address is refused);
  - credential-like variables that are not the provider's own (`*_TOKEN`, `*_SECRET`, `*_PASSWORD`, `GITHUB_*`, `AWS_*` and similar) are removed from the environment of the child process;
  - the OpenCode session of the advisor is deleted after the run, and the processes that a WSL launcher leaves behind are cleaned up.
- The pattern of the `auth` class of the error classifier is narrower: text patterns apply only to answers with status 401, 403 or no status, so a 407, a 511 or a 400 whose body mentions a token do not count as `auth`, and "proxy authentication" or "network authentication" is not an authorization failure of the provider.
- Web panel: the model list of the AI Advisor page is cached for 60 seconds and shared by simultaneous requests, and the `opencode models` process is aborted when the last request that waits for it goes away. An API request that the browser marks as `Sec-Fetch-Site: cross-site` (or `same-site` without a matching `Origin`) is refused with status 403. The advisor errors map to HTTP statuses (see [docs/web-panel.md](docs/web-panel.md)).
- Role seeds in `.opencode/agents/`: read-only roles deny more forms of the allowed git commands (for example `*--output*`, `*--ext-diff*`, `*--textconv*`), and the roles that edit files ask before they edit `**/scripts/ai/**` and `**/.opencode/**` at any depth.
- Git submodule mode, hardening after the review:
  - the submodule path must match `^[A-Za-z0-9._-]+(/[A-Za-z0-9._-]+)*$` with no `.` or `..` segment; a path with a space, `%`, `?`, `#`, a quote, `;`, `&`, `$`, a backtick or a bracket is refused before anything is written and makes a lock file invalid;
  - the bootstrap refuses a `.gitmodules` url that has credentials, a query or a fragment and compares the url exactly with the `remote` of the lock file;
  - `doctor` reports a submodule `HEAD` that differs from the lock, uncommitted changes to tracked files of the submodule and an uninitialised submodule as `FAIL` (exit code 1) in the `submodule` mode, each with the fix;
  - the trust model is written down: the launcher imports the plugin of the pinned submodule at every OpenCode start, and there is no verification at load time; the integrity of that code is the pinned commit that the host commits, and `doctor`, `ai-agent version` and `git status` show a moved or edited submodule ([docs/git-integration.md](docs/git-integration.md#trust-model)).
- A `lite` `run` always reads the OpenCode version live and does not trust the cached value.
- `scripts/ai/lib/server.mjs` refuses a readiness route that answers with a web page instead of JSON, which is what OpenCode 2.x does.

### Fixed

- A failed OAuth refresh (`token refresh failed`, `refresh token is invalid`, `invalid_grant`) is classified as `auth`.
- The pages of the web panel no longer wait for the model list of OpenCode; the AI Advisor page and the advisor model in Settings fill that part in when OpenCode answers.
- The model select of the advisor shows a placeholder and preselects no model.
- Empty charts show a note instead of empty axes.
- The provider state `closed` is translated in the Ukrainian interface, and the helper that shows a provider state in words no longer returns the internal name for a state it did not translate.
- `findRoot` finds the host when a command runs from inside the manager's submodule, with these rules: a folder is taken for the manager's submodule only when its `.git` is a gitlink file whose gitdir contains `/.git/modules/` (a linked worktree under `.git/worktrees/` is not a submodule), it has `scripts/ai/manifest.json` and it has no `.opencode/ai-agent-manager.lock.json`; so a host that is itself a submodule of a monorepo (it has a lock file) resolves to itself. The superproject of the manager's submodule is used only when it has a lock file or `.opencode/config/defaults.json`, or when the submodule is the running engine (the first install); otherwise the root of the running engine is used, so a standalone engine started inside an unrelated project's submodule writes nothing there.
- An outcome id that comes from a replayed record is accepted only when it has the expected prefix and the characters `A-Za-z0-9:_.-` (up to 200); otherwise a new id with a random suffix is made.
- Smaller findings of the review (wording of messages, tests) were fixed as well.
- Lint findings of stricter configurations: `no-useless-assignment` and `preserve-caught-error`.

### Notes

- OpenCode 2.x (Desktop and CLI, checked on 2.5.1) is not supported: there is no adapter, and the manager refuses it with an exact message.
- The answer of the AI Advisor with a real provider was not verified: the authorizations on the test machine had expired. The isolation was verified against a real OpenCode 1.18.3 and a mock provider.
- Native Linux and macOS were not tested.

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

[0.2.4]: https://github.com/anatoliWeb/ai-agent-manager/releases/tag/v0.2.4
[0.2.3]: https://github.com/anatoliWeb/ai-agent-manager/releases/tag/v0.2.3
[0.2.2]: https://github.com/anatoliWeb/ai-agent-manager/releases/tag/v0.2.2
[0.2.1]: https://github.com/anatoliWeb/ai-agent-manager/releases/tag/v0.2.1
[0.2.0]: https://github.com/anatoliWeb/ai-agent-manager/releases/tag/v0.2.0
[0.1.0]: https://github.com/anatoliWeb/ai-agent-manager/releases/tag/v0.1.0

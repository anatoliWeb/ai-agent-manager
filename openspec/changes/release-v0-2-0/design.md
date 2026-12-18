# Design: release v0.2.0

This note is the contract between the parts of the release. Names here are final unless a task says otherwise.

## 1. Settings layers

Resolution order, lowest first, for every key:

1. built-in values (code),
2. project defaults `.opencode/config/defaults.json` (tracked),
3. `.opencode/local.json` without its `overrides` block (ignored by Git; v0.1.0 semantics),
4. environment variables `AI_*`,
5. user overrides: the block `overrides` of `.opencode/local.json`, written only by `ai-agent config set` and the web panel,
6. runtime state (`.opencode/runtime/*`), which is never a source of settings.

Compatibility with v0.1.0: layers 2 to 4 keep their order. Layer 5 exists only for the keys in the table below, so a v0.1.0 file cannot change meaning. `use`, `provider` and `assign` keep writing the top level of `local.json` (layer 3), as before. The panel calls the same functions for them and shows when an environment variable wins.

| Key (dotted)          | ENV                       | Type, range           | Built-in  |
| --------------------- | ------------------------- | --------------------- | --------- |
| `language`            | `AI_LANG`                 | `auto`, `en`, `uk`    | `auto`    |
| `maxAgents`           | `AI_MAX_AGENTS`           | int 1-10              | 5         |
| `agentQueueSeconds`   | `AI_AGENT_QUEUE_SECONDS`  | int 0-3600            | 300       |
| `fileLeases`          | `AI_FILE_LEASES`          | bool                  | true      |
| `leaseSeconds`        | `AI_LEASE_SECONDS`        | int 10-86400          | 900       |
| `autoFallback`        | `AI_AUTO_FALLBACK`        | bool                  | true      |
| `autoRecovery`        | `AI_AUTO_RECOVERY`        | bool                  | true      |
| `stats.enabled`       | `AI_STATS`                | bool                  | **true**  |
| `stats.retentionDays` | `AI_STATS_RETENTION_DAYS` | int 1-3650            | 30        |
| `stats.maxMegabytes`  | `AI_STATS_MAX_MB`         | number 0.1-500        | 5         |
| `web.enabled`         | `AI_WEB_ENABLED`          | bool                  | false     |
| `web.host`            | `AI_WEB_HOST`             | loopback address only | 127.0.0.1 |
| `web.port`            | `AI_WEB_PORT`             | int 0-65535           | 8095      |
| `web.autoPort`        | `AI_WEB_AUTO_PORT`        | bool                  | true      |

`web.host` has no override: it comes from the built-in value, the defaults, the local file or the environment, and a non-loopback value is refused when the panel starts.

Locks (the panel and `config set` cannot bypass them):

- `AI_STATS` set to a false value locks `stats.enabled` off. `AI_WEB_ENABLED` set to a false value locks `web.enabled` off.
- Provider permissions (`AI_DISABLED_PROVIDERS`, `AI_<NAME>_ENABLED`, `disabledProviders`) are not overridable and cannot be widened by the panel; the panel can only call `provider disable|enable` with the same checks as the command line.
- Profile permissions: `use` and `assign` keep their validation.

`stats.enabled` in `defaults.json` is ignored in v0.2.0 (the v0.1.0 seed carried `false` as a placeholder that no file could change). The built-in value is `true`. The seed file no longer contains it.

`resolveSettings(ctx)` returns `{ settings, sources, details, locks }`. `sources` keeps the v0.1.0 shape (top-level key to label). `details` maps every dotted key of the table to `builtin`, `defaults`, `local`, `env <NAME>` or `override`. `locks` maps a locked dotted key to a reason string.

`ai-agent config list|get|set|reset` is the command line to layer 5. `reset` needs `--yes`.

## 2. Localization

- Languages: `en` (default) and `uk`. Resolution: `AI_LANG`, then the override `language`, then `LC_ALL`, `LC_MESSAGES`, `LANG` (a value that starts with `uk` selects Ukrainian), then `en`.
- `scripts/ai/lib/i18n/index.mjs` exports `languageOf(ctx)` and `t(ctx, key, params)`. Catalogs live in `scripts/ai/lib/i18n/catalog/<area>.mjs`; each exports `{ en: {...}, uk: {...} }`. Areas: `common`, `status`, `doctor`, `run`, `install`, `stats`, `config`, `web`, `git`. A missing Ukrainian key falls back to English, a missing English key returns the key. Placeholders are `{name}`.
- Never translated: JSON output (`--json`), field names, ENV names, command names, file names, log lines in `.opencode/runtime`.
- A test checks that both languages have the same keys and the same placeholders, and that no catalog string is empty.
- The web panel has its own catalogs `scripts/ai/web/public/i18n/en.json` and `uk.json`; the choice is kept in the browser (`localStorage`). The first value is the override `language` when it is not `auto`, otherwise the browser language.
- Documentation: English in `README.md` and `docs/*.md`, Ukrainian in `README.uk.md` and `docs/uk/*.md`. Both README files start with a language switch line.

## 3. Statistics

- On by default; `AI_STATS=0` (or the override `stats.enabled=false`) stops all new records and any stats analysis. Existing records stay until retention or `stats clear --yes`.
- Every record may carry `id`: `m:<messageId>` for a message and an error, `r:<sessionId>:<messageId>:<attempt>` for a retry (`r:<sessionId>:<attempt>` when the message is unknown), `s:<sessionId>:<at>` for a switch. `recordUsage` skips a record whose `id` already exists in the last 512 KiB of the file, and `readStats` drops duplicate ids, so a replayed event or a second process never counts twice.
- Optional fields added: `task` (the `--task` id of a supervised run, only when the supervisor knows it), `retryAfterMs` is not stored. No value is invented: a missing field stays missing and is shown as unavailable.
- Groups: `provider`, `model`, `agent`, `project`, `session`, `day`, `kind` and the new `task`.
- `stats export --format json|csv [--since] [--by]` writes to standard output. The web API has the same data.
- Cost, prompts, responses, headers and file contents are never stored.

## 4. Web panel

Files: `scripts/ai/lib/web/{server,api,ports,runtime,open}.mjs`, `scripts/ai/lib/cli/web.mjs`, static files in `scripts/ai/web/public/` (`index.html`, `app.js`, `styles.css`, `i18n/*.json`, `vendor/chart.umd.js` with its licence). No npm dependency: `node:http` serves the files and the JSON API; the chart library is vendored.

Commands: `ai-agent web start|stop|status|open [--no-open]`; the internal `ai-agent web serve` runs the server in the foreground. `start` and `open` need `web.enabled`; if it is false the command prints how to enable it (`ai-agent config set web.enabled true` or `AI_WEB_ENABLED=1`) and exits with 2.

Start sequence:

1. Read `.opencode/runtime/web.json`. If it names a live process and `GET /api/health` returns this project's `instance`, reuse it and print the address.
2. Otherwise remove the stale file, spawn a detached `node <engine> --root <root> web serve` (no console window, stdio ignored), and wait up to 15 s for `web.json` plus a successful health check.
3. In `serve`: try `web.port`; on `EADDRINUSE` or `EACCES`, when `web.autoPort` is true, try the next port, at most 20 further ports; with `autoPort` false fail with a clear message. Port `0` means "any free port". The configured value is never changed; the actual port goes to `web.json` only.
4. After `listen`, request `/api/health` on the real address and check `instance`; on failure close and exit 1.
5. Write `web.json` (mode 600): `{ instance, pid, host, port, url, root, version, startedAt, token }`. The file is ignored by Git (it lives in the runtime folder).

`stop`: read `web.json`, call `POST /api/shutdown` with the token and wait until the port is closed; never kill a process by pid. If the address answers with another instance or does not answer and the pid is dead, only the stale file is removed. Third-party processes on the port are never touched.

Two projects run two panels: each has its own runtime file, instance id and port.

Security rules:

- Token model: the per-run token and the data pages protect against other web pages and DNS rebinding, not against another operating-system account on the same computer that can open the loopback port; the panel is a single-user local tool and the documentation says so.
- Bind only to a loopback host (`127.0.0.0/8`, `::1`, `localhost`); refuse anything else.
- Reject a request whose `Host` header is not the bound loopback address and port (DNS rebinding).
- Every `POST` needs the header `X-AAM-Token` equal to the token of the run, an `Origin` (when sent) equal to the panel origin and `Content-Type: application/json`. The token is embedded in the served `index.html` only; no CORS headers are sent.
- Body limit 64 KiB. JSON only. No endpoint accepts a file path, a command or a URL. Settings keys are a fixed list.
- No endpoint returns environment values, API keys, auth files, prompts or file contents. Provider and model data is limited to identifiers.
- `stats clear` and `slots clear` need the body field `confirm: "yes"`; the UI asks twice.
- No telemetry and no outbound request except to the local OpenCode CLI the manager already uses.

API (all JSON, prefix `/api`): `GET health`, `overview`, `agents`, `profiles`, `stats`, `stats/export`, `slots`, `settings`; `POST agents/assign`, `profiles/use`, `providers/set`, `settings/set`, `settings/reset`, `stats/clear`, `slots/clear`, `shutdown`. A value that is not available is returned as `{ "available": false, "reason": "..." }` and shown as such; the panel has no sample data.

Pages: Dashboard, Agents, Profiles, Statistics, Sessions and Queue, Settings. Language switch English / Українська in the header.

## 5. Git integration of host projects

Modes (field `gitMode` of the lock file):

- `vendored` (v0.1.0 behaviour, kept on update): engine files are tracked by the host.
- `pinned` (default for a new `install --from` into a host without a lock file): the engine is restored from the pinned version and ignored by Git.

Classification of files in a host:

| Class                | Paths                                                                                                                                              | Git (pinned)                       |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| pin and bootstrap    | `.opencode/ai-agent-manager.lock.json`, `.opencode/ai-agent-bootstrap.mjs`                                                                         | tracked                            |
| project-owned        | `.opencode/agents/**`, `.opencode/config/**`, `.opencode/profiles/**`, `AGENTS.md`, `openspec/**`, connection docs, `package.json`                 | tracked                            |
| restorable universal | `scripts/ai/**`, `.opencode/plugins/ai-agent-manager.js`, `tests/ai/**` (only with `--with-tests`)                                                 | ignored, restored by the bootstrap |
| generated            | `.opencode/opencode.jsonc`, root `opencode.jsonc` with the generated marker                                                                        | ignored                            |
| local                | `.opencode/runtime/**`, `.opencode/local.json`, `.opencode/node_modules`, `.opencode/package*.json`, `.opencode/bun.lock*`, `.opencode/.gitignore` | ignored                            |

The managed block in `.gitignore` is regenerated from the lock file mode: in `pinned` mode it also lists the restorable and generated paths. A root `opencode.jsonc` without the marker is never ignored and never touched. The whole `.opencode` folder is never ignored.

Lock file (version 1, extra fields allowed): `{ lockVersion, name, version, commit, ref, remote, withTests, gitMode, files }`. `commit` and `remote` are required for `pinned`.

Bootstrap `.opencode/ai-agent-bootstrap.mjs` (no imports except `node:*`, installed as a managed file that is tracked by the host):

1. Read the lock file. Fail with a readable message when it is missing or has no `commit`, `remote` and `version`.
2. If every managed file listed in the lock exists with the recorded sha256 and `scripts/ai/ai-agent.mjs` exists, print `up to date` and go to 6.
3. Choose the source: `--from <dir>`, else the cache `<cache>/<commit>` (`AI_AGENT_CACHE`, else the per-user cache folder of the OS), else `git clone` of the lock `remote` (https or ssh only, credentials stripped) and `git checkout --detach <commit>`.
4. Verify: `git rev-parse HEAD` equals the pinned `commit`; the tag `ref`, when the lock has one, resolves to the same commit; `scripts/ai/manifest.json` has the pinned `version` and `name`; the sha256 of every `managed` entry of the lock equals the sha256 of the same file in the source. Any mismatch stops the run before a file is written.
5. Run `node <source>/scripts/ai/ai-agent.mjs --root <host> install --from <source> --version <version>` (existing installer, with backup and lock).
6. Print `doctor` and `validate` as next steps. `--check` does steps 1-4 and writes nothing.

The bootstrap never downloads "latest", never runs a script it did not verify, and never installs a Git hook. Hosts run it explicitly (`node .opencode/ai-agent-bootstrap.mjs`, or the `ai:prepare` script that `install --from` adds to `package.json`).

`ai-agent git status` lists files by class with their Git state. `ai-agent git untrack` is a dry run; with `--yes` it checks that the lock is complete and the bootstrap exists, that no restorable file differs from the lock, that the pinned source is verifiable (`--from` or cache or clone), writes a backup of the list and the files under `.opencode/runtime/backups/`, runs `git rm --cached` on the restorable and generated files only, switches the lock to `pinned`, and rewrites the ignore block. Working files stay on disk. It never commits.

Update of a host (the published flow): `install --from <new clone> --version <new>` rewrites the lock (new commit, version, hashes) and, in `pinned` mode, nothing else becomes tracked. The host reviews and commits the lock and the bootstrap. Roll back with `install --rollback` or by restoring the previous lock and running the bootstrap.

## 6. Install prompts

`prompts/INSTALL.en.md` and `prompts/INSTALL.uk.md` are copy-ready instructions for an AI agent. They contain no project name, no operating-system specific path and no absolute path. The agent finds the recommended stable version as the highest tag `vMAJOR.MINOR.PATCH` of the manager repository (`git ls-remote --tags --refs`), clones that tag, checks the manifest version, runs `install --from ... --dry-run` and then the real install, reads the real providers and models from `providers --check` and `models --check`, proposes a profile, leaves the project agents and settings in place, checks the ignore block, runs `doctor` and `validate`, prints the commands to start (`run`, `web start`), and returns to the main task.

## 7. Release and update of a host

After the checks: README (both languages), docs, CHANGELOG (English, Ukrainian copy in `docs/uk/CHANGELOG.md`), `.env.example`, version `0.2.0` in `package.json`, `package-lock.json` and `scripts/ai/manifest.json`, commits, annotated tag `v0.2.0`, push of `main` and the tag to the manager repository without force. The first host is then updated with `install --from <clone at v0.2.0> --version 0.2.0`, switched to `pinned` mode after a verified bootstrap, and committed locally without a push.

## 8. Risks

- A pinned host needs Git and network access (or a cache or `--from`) on a new machine. The bootstrap explains this and supports `--from`.
- The chart library is third-party code inside the engine; its licence notice is shipped next to it and listed in the docs.
- Real OpenCode behaviour (plugin loading from an ignored path, token metadata) is verified with the existing mock-provider integration tests and one clean-checkout run, not with paid requests.

## 9. Settings added for analytics and the advisor

| Key (dotted)        | ENV                  | Type                      | Built-in  |
| ------------------- | -------------------- | ------------------------- | --------- |
| `analytics.enabled` | `AI_ANALYTICS`       | bool                      | true      |
| `advisor.enabled`   | `AI_ADVISOR_ENABLED` | bool                      | **false** |
| `advisor.model`     | `AI_ADVISOR_MODEL`   | `provider/model` or empty | empty     |

`AI_ANALYTICS` or `AI_ADVISOR_ENABLED` set to a false value locks the key off. Switching analytics or the advisor off never touches the manager, fallback, profiles or the statistics collection. Analytics only reads existing records; when `stats.enabled` is false nothing new is written for analytics (task commands refuse with a message) and the AI actions of the advisor (`analyze`, `recommend`) are refused; the deterministic recommendations and proposals, which call no model, keep working on the retained records.

## 10. Task outcomes and analytics

The completion of an AI answer is never a successful task. A task counts as accepted, rejected or failed only when someone says so explicitly.

Ledger `.opencode/runtime/outcomes.jsonl` (same lock, retention and size limits as `stats.jsonl`, same redaction, ignored by Git). Record kinds: `task-start` (`task`, optional `type`, optional `openspec` reference text), `task-result` (`result`: `accepted`, `rejected`, `failed`, `abandoned`; optional `note`), `test` (`passed` boolean, optional `count`, `failed`), `review` (`verdict`: `approved` or `changes_requested`, optional `fixes` integer). Every record has `at`, `id` (`o:<kind>:<task>:<at>`), `task`, `source` (`cli` or `panel`). The latest `task-result` of a task wins; older ones stay in the file.

Linking: stats records carry `task`. The supervisor sets it from `--task`. `ai-agent task begin <id> [--type <t>] [--openspec <ref>]` writes `.opencode/runtime/task-current.json` and the plugin tags the following stats records with that task until `task end`/a result command clears it (one current task per project; parallel tasks are not distinguished and this is documented). Commands: `ai-agent task begin|end|accept|reject|fail|abandon|test|review|list|show`. All of them refuse with exit code 2 when `stats.enabled` or `analytics.enabled` is false (no hidden writes) and need no AI.

Attribution of a task to a model: the (agent, model, provider) with the most `message` records of the task is the primary one; a task whose messages are split so that no pair has at least 60 percent of them is `mixed` and is left out of per-model success rates (it still counts in totals).

`scripts/ai/lib/analytics.mjs` exports `analytics(ctx, { since, until, by = "model", filters = {}, minSample = 5 })` with `by` in `model|agent|provider|type|day` and filters `agent, model, provider, type`. It returns `{ enabled, statsEnabled, lockedBy, meta: { since, until, by, minSample, records, outcomes, tasks }, rows, totals, series, available }`. A row has: `key`, `tasks`, `decided`, `accepted`, `rejected`, `failed`, `abandoned`, `open`, `mixed`, `successRate` (accepted / decided, percent with one decimal, or `null`), `status` (`ok`, or `insufficient_data` when `decided < minSample`), `tokens` `{ input, output, reasoning, cacheRead, cacheWrite, total }` (null when OpenCode reported none), `tokensPerTask`, `tokensPerAccepted`, `time` `{ meanMs, medianMs, perAcceptedMs }` (task time = sum of the durations OpenCode reported for the task messages; null when none), `retries`, `retriesPerTask`, `providerFailures` (error records), `switches` (fallback), `tests` `{ passed, failed }`, `reviews` `{ approved, changesRequested, fixes }` (null when no review was recorded). `series` is per UTC day. `available` says which groups of fields have data. A rate is never computed below `minSample`; the UI and the CLI show "Not enough data".

`ai-agent analytics [--by] [--since] [--until] [--agent --model --provider --type]` prints the rows. `--json` gives the object above.

## 11. Recommendations and the simulator

`scripts/ai/lib/advisor/recommend.mjs` exports `recommend(ctx, { since, until, minSample = 5, deps })` → `{ status: "ok" | "insufficient_data", recommendations, skipped }`. For each active role it takes the model aliases that the active profile allows for that role (the same check as `assign`), keeps those whose provider is enabled, not blocked and listed by OpenCode (`deps` supplies the OpenCode model list; when it is unavailable the candidate is `unverified` and not recommended), and compares the current model with each candidate on tasks of the same role and the same task type (comparable = same agent role and equal `type`, or both untyped), using only decided tasks that are not `mixed`. A candidate is recommended only when all hold: both sides have at least `minSample` decided tasks; candidate success rate is not lower than the current one (Wilson lower bounds are used for the confidence only, not to excuse a lower rate); retries per task and fixes after review are not higher; and it saves at least 10 percent of tokens per accepted task or of time per accepted task. A weaker model is never recommended because it uses fewer tokens. Confidence: `low` below 10 decided tasks on either side, `medium` from 10 to 29, `high` from 30. A recommendation is `{ id, agent, current: { alias, model }, proposed: { alias, model }, reason, confidence, sample: { current, candidate, from, to, comparable }, expected: { successDelta, tokensSavedPercent, timeSavedPercent, retriesDelta }, unavailable: [..] }` where each `expected` value is a number or `null`. Deterministic, no AI call.

`scripts/ai/lib/advisor/simulate.mjs` exports `simulate(ctx, { agent, current, alternative, tasks, minSample, since, until })` → `{ status: "ok" | "insufficient_data", reason, actual: { current, alternative }, forecast: { tasks, tokens: { current, alternative, difference, savedPercent }, timeMs: { ... }, successRate: { current, alternative, delta }, retryRisk: "lower" | "similar" | "higher" | "unknown" } }`. `actual` holds historical figures only; `forecast` holds the extrapolation (mean per task times the requested number of tasks) and is labelled as a forecast everywhere. Below `minSample` on either side the status is `insufficient_data` and no saving is printed. No money, no subscription cost.

## 12. AI Advisor

Gated by `advisor.enabled` and `analytics.enabled`; never runs in the background; it runs only when the user clicks or types an action. Model: any model that OpenCode lists and that the active profile allows (provider enabled, not blocked); chosen per request or stored as `advisor.model`. It uses OpenCode's own login and providers; the manager stores no key and calls no provider API itself.

Actions: `analyze` (AI text analysis of the aggregated numbers), `recommend` (AI proposal of structured changes), `compare` (the deterministic simulator for two models), `preview`, `apply`, `reject`, `rollback`. The deterministic recommendations of section 11 can be turned into a proposal without any AI call.

Privacy: the model receives only an allowlisted payload: the aggregate rows of section 10, the active profile name and its allowed providers, role to alias assignments, the list of allowed available models and the recommendation list. It never receives code, file contents, prompts or responses of sessions, notes, task ids that look like paths, environment values or secrets. A test checks the payload against a forbidden-content list.

Running the model: a non-interactive OpenCode invocation (`opencode run` with the chosen model) in an empty temporary directory with all tools denied, so it can read nothing of the project; the prompt asks for JSON only. The call is injectable (`deps.runModel`) so tests use a mock. Token use of the advisor is stored as stats records `kind: "advisor"` (provider, model, tokens, duration) when `stats.enabled` is true, and is excluded from the task analytics and shown on its own line.

Proposal = `{ id, createdAt, source: "deterministic" | "ai", model, summary, changes: [{ type: "assign-role", role, from, to, reason }], status: "pending" | "applied" | "rejected" | "rolled-back" }` stored in `.opencode/runtime/advisor/proposals/<id>.json`. The only change type in this release is `assign-role` (the same effect as `ai-agent assign <role> <alias>`). Anything else in an AI answer is dropped and listed as rejected with the reason.

Apply sequence: (1) check supported change types and fields; (2) check the alias exists and its model is available; (3) check the profile allows it (`validateOverrides`); (4) show old and new values and the expected result; (5) require explicit confirmation (`--yes`, or the confirmation dialog of the panel); (6) refuse while agents or a supervised run are active unless the user adds `--allow-active` (the change then affects new launches only; running sessions keep their model); (7) back up `.opencode/local.json` under `.opencode/runtime/backups/advisor-<stamp>/`; (8) apply through the same code as `assign` (local file plus regenerated overlay); (9) run the registry validation and roll back automatically when it fails; (10) `rollback` restores the backed-up values and regenerates the overlay; a proposal can be rolled back once.

Commands: `ai-agent advisor analyze|recommend [--model p/m]`, `advisor propose` (deterministic), `advisor list|show <id>|preview <id>|apply <id> --yes [--allow-active]|reject <id>|rollback <id> --yes`.

## 13. Boundaries

Each manager instance works for one project. There is no central panel for several projects, no shared statistics between projects and no such roadmap item. Projects share the source code of the manager, not configuration, statistics or runtime. Automatic adaptive optimization without the user is out of scope: every change is a proposal that the user confirms.

## 14. Short prompts, Git submodule and removal

Entry points. The READMEs have a Quick Start with one or two lines per action that point an OpenCode session at `prompts/INSTALL.<lang>.md`, `UPDATE.<lang>.md` or `REMOVE.<lang>.md` on the `main` branch of the manager repository (raw URL). The files are the full instructions for the AI agent. `main` may change between releases, so each prompt tells the agent to: confirm that the instruction URL belongs to the official repository (`github.com/anatoliWeb/ai-agent-manager`), state the planned operations to the user and get a go-ahead before any change, and install or update the manager code only from a stable, verified release tag (annotated tag `vMAJOR.MINOR.PATCH` that is reachable from `main`, whose `scripts/ai/manifest.json` version equals the tag; the commit is shown to the user and then pinned in the lock file). No remote script is piped to a shell, nothing unverified is run, a push of the host project needs the user's explicit permission, and the English and Ukrainian files describe the same steps in the same order (a test compares their step headings).

Recommended method: Git submodule. The host adds the manager repository as a submodule (default path `tools/ai-agent-manager`, chosen with the user), checks out the stable tag in it, then runs the installer from that folder: `node <submodule>/scripts/ai/ai-agent.mjs --root . install --from <submodule> --version <x.y.z>`. The host tracks `.gitmodules`, the submodule pointer (the pinned commit), the lock file, the bootstrap and its own files; the engine copies stay ignored (`pinned` mode). Alternative: `install --from <any local clone>` as before; with a `git clone` outside the host the lock is pinned by commit and remote and the bootstrap clones on demand.

Lock field `submodule`: when `--from` is a registered submodule of the host (path listed in `.gitmodules`), the lock records its posix relative path. The bootstrap then runs `git submodule update --init -- <path>` (only when the `.gitmodules` URL equals the lock `remote` after credential stripping), uses the folder as the source and applies the same verification (commit, tag, manifest, checksums) before installing. `ai-agent version`, `doctor` and `git status` show the submodule, whether it is initialised and whether its HEAD equals the locked commit; the submodule path is never put into the ignore block.

Update (prompt `UPDATE`): read the installed version (`ai-agent version`, lock), `git -C <submodule> fetch --tags` and list stable tags newer than the installed one, read `CHANGELOG.md` between the versions (Migration notes first) from the candidate tag, compare `scripts/ai/manifest.json` compatibility with Node and OpenCode, dry run (`install --from ... --dry-run`), a backup (the installer writes it; the prompt also records the current submodule commit), keep local settings (`.opencode/local.json`, own agents, config and profiles are never overwritten), apply the migration steps of the changelog, check out the new tag in the submodule, `install --from`, `doctor`, `validate`, a smoke command, and describe the rollback (`install --rollback` and `git -C <submodule> checkout <old commit>`). The agent commits or pushes nothing without permission.

Removal (prompt `REMOVE`): `ai-agent uninstall --managed [--keep-runtime] [--export-stats <file>] [--yes]`. Without `--yes` it prints the plan and exits with 2. The plan lists: managed files of the lock whose sha256 still equals the lock (removed), managed files that changed locally (kept and named), the lock file and the bootstrap (removed), generated configuration with the generated marker (removed, so OpenCode runs with its normal configuration again; a foreign `opencode.jsonc` is never touched), the `ai-agent` and `ai:prepare` scripts of `package.json` when they still have the manager's value, the managed `.gitignore` block, and `.opencode/runtime` (kept with `--keep-runtime`; `--export-stats <file>` first writes the statistics as JSON to that file). Seed files (own agents, config, profiles), `local.json`, `AGENTS.md`, OpenSpec and every other project file are never removed. The submodule is not removed by the command; the prompt asks the user and then runs the git steps (`git submodule deinit`, `git rm`, remove the module folder) itself, and unstages nothing else. The older `uninstall --yes` keeps its v0.1.0 meaning.

Manifest: `scripts/ai/manifest.json` gets `"compat": { "node": ">=20", "opencode": "1.x" }`, read by the update prompt and shown by `ai-agent version`.

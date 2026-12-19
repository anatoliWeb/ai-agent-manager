# Security

Українська: [uk/security.md](uk/security.md)

> Purpose: describe what the manager reads and writes, how secrets and permissions are protected, which data-handling rules apply and which limitations are known.

Short overview of security: [../README.md](../README.md#security). Profiles and providers: [models-and-profiles.md](models-and-profiles.md). Roles and permissions: [roles.md](uk/roles.md) (Ukrainian).

Evidence marks: `unit` (unit test), `fake` (supervisor against a fake server), `real` (real OpenCode 1.18.3 with a mock provider), `not run`. Pass statuses are recorded by the coordinator ([testing.md](uk/testing.md), Ukrainian).

## Secrets

- The manager does not read, copy or store provider credentials. The login is done by OpenCode itself (`opencode providers login <id>`), with your own account on each computer.
- Nothing of the local state gets into Git: the managed block of `.gitignore` ignores `.opencode/runtime/`, `.opencode/local.json`, `.opencode/opencode.jsonc`, `.opencode/node_modules/`, `.opencode/package.json`, `.opencode/package-lock.json`, `.opencode/bun.lock*`, `.opencode/.gitignore`. `ai-agent doctor` checks with `git check-ignore` that `runtime/state.json`, `local.json` and the `opencode.jsonc` overlay are ignored.
- In `pinned` mode the `.gitignore` block also ignores the restorable engine and the generated files ([git-integration.md](git-integration.md#file-classes)). The `overrides` block in `.opencode/local.json` and `.opencode/runtime/web.json` (the panel token) are ignored too.
- Tracked files (registries, profiles, roles, the root `opencode.jsonc`) contain no keys, tokens or paths of a specific computer.
- The path to OpenCode (`openCode.bin`) is taken only from `.opencode/local.json` or `AI_OPENCODE_BIN`; a value from the tracked `defaults.json` is ignored, so a file changed in Git cannot replace the program that the manager starts (`unit`, `hardening.test.mjs`).
- Roles are forbidden to read `auth.json` (the rule `*auth.json*` in role files).
- Tests and documentation use fake values only (`fake-test-key` in the integration harness; in redaction tests the fake tokens are assembled from parts).

## Logs and state

Redaction rules (`scripts/ai/lib/redact.mjs`) apply to every log record and to stored messages:

| What                                                                                                                                                                    | Action                               |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| Keys `prompt`, `content`, `body`, `responseBody`, `responseHeaders`, `headers`                                                                                          | the value is replaced by `[omitted]` |
| Keys `authorization`, `cookie`, `set-cookie`, `x-api-key` and any keys that contain `token`, `secret`, `password`, `api key`/`api_key`, `credential`                    | `[redacted]`                         |
| Strings like `sk-...`, `rk-...`, `pk-...`, `ghp_...` and other `gh*_`, `AIza...`, `AKIA...`, `npm_...`, `glpat-...`, `hf_...`, `xox*-...`, `sk_live_...`, `sk_test_...` | `[redacted-token]`                   |
| `Bearer <token>`                                                                                                                                                        | `Bearer [redacted]`                  |
| `Authorization: Basic\|Token\|Digest <value>`                                                                                                                           | `[redacted]`                         |
| Credentials in a URL (`https://user:password@host`)                                                                                                                     | `https://[redacted]@host`            |
| JWT                                                                                                                                                                     | `[redacted-jwt]`                     |
| PEM private keys                                                                                                                                                        | `[redacted-key]`                     |
| `key=value`, `"api_key": "..."`, tokens in a query (`?token=`, `&key=`)                                                                                                 | the value is replaced                |
| Long hex (40+) and long base64-like strings (48+)                                                                                                                       | `[redacted-hex]`, `[redacted-blob]`  |

In addition:

- The body of a provider response (`responseBody`) is used for classification only. It does not get into the stored message, even if it echoes the prompt (`unit`, `hardening.test.mjs`).
- The log keeps the error class, the status, the provider, the model, the role, the session id and a truncated message (up to 240 characters in the classifier, up to 400 in the log). Prompts and model responses are not stored in `.opencode/runtime/`.
- The event `permission-rejected` stores the name of the permission and patterns truncated to 80 characters and redacted (`fake`, `real` for the rejection itself).
- Identifiers of steps (`ai-agent mark`), tasks (`--task`) and cycles (`--cycle`) are cleaned to the characters `[\w.:@/+-]`, the rest is replaced by `_`, at most 80 characters. The comparison (`marked`) uses the same form (`unit`).
- JSON files of the manager (`state.json`, `session.json`, `local.json`, `opencode-version.json`) and `log.jsonl` are created with permissions `0600`; on Windows this is best effort (`not run`: there is no separate test for permissions).
- The log rotates when it is larger than 1 MiB (`log.jsonl.1`).
- Redaction is heuristic: it does not guarantee that it recognizes a new unknown token format. So the log and `state.json` must not go into tickets without a review.

## Permissions

- Permissions are set only by the role files `.opencode/agents/<id>.md`. Profiles, aliases and model switching do not change them: the generated configuration gets only `model`/`variant` of roles, `small_model`, `enabled_providers` and, if needed, `provider.<id>.options`.
- A model switch does not bypass permission requests. In supervised mode every permission request (`permission.asked` in OpenCode 1.18.3) is rejected (`reject`) and written to the log as `permission-rejected` (`real`, integration scenario g)). A request that could not be rejected is logged as `permission-reject-failed`; if the session goes silent after that, the supervisor treats it as `permission-stuck`: the run ends with status `failed` and the message `a permission request could not be rejected (not a provider fault; health unchanged)`, the provider is not opened, there is no switch (`not run`: there is no separate test). In `lite` mode OpenCode itself shows permission requests to the user.
- Read-only roles (`reviewer`, `security`, `researcher`) and the orchestrator have `edit: deny`; their shell allows only reading git, without `rg`/`ls`/`Get-Content` and the like. For these roles, `documentation` and `git-manager`, `*--output*` and `*>*` are additionally forbidden; for all roles with shell rules `*--pre*`, `*--no-index*`, `*--ext-diff*`, `*--textconv*` and `*auth.json*` are forbidden (an external diff or text conversion program, or a diff outside the repository, would run or read what the read-only git rule does not intend). The orchestrator has one more shell rule: `npm run ai-agent -- task *` is allowed, so that it can record the outcome of an OpenSpec task ([analytics.md](analytics.md#outcomes-of-openspec-tasks)).
- The orchestrator may delegate only to the listed roles and the built-in `explore`; the built-in `general` is forbidden.
- Editing roles (`developer`, `frontend`, `backend`, `qa`, `devops`, `documentation`) have `edit` as an object: everything is allowed, but `.opencode/**`, `scripts/ai/**` and `opencode.jsonc` need confirmation, so that a role does not rewrite the manager or its plugin unnoticed. The same two folders are also listed as `**/.opencode/**` and `**/scripts/ai/**`, so that an engine copy inside a subfolder (for example a Git submodule) is covered too.
- Destructive commands are forbidden (`deny`) in role files: `git reset --hard*`, `git clean*`, all forms of `git push --force`/`-f`, `git checkout -- *`, `git restore*`, `rm -rf*`, `rm -fr*`, `rmdir /s*`, `del /s*`, `Remove-Item *-Recurse*`. `git-manager`: `git commit`, `git push` and `git merge` need confirmation, while `git rebase`, `git commit --amend`, `git filter-branch`, `git update-ref`, `git push --delete` are forbidden.
- Evidence (`unit`): `registry.test.mjs`, `hardening.test.mjs`, `lifecycle.test.mjs` check the texts of role files. The operation of these rules in real OpenCode was not checked separately (`not run`).
- Permissions of built-in OpenCode sub-agents (`explore`) are decided by OpenCode, not by this standard.

### The task rule of the orchestrator

- The allow rule `npm run ai-agent -- task *` is the only shell command that the orchestrator may run besides reading git. `*>*` and `*--output*` still apply after it. A chained, piped or substituted command (`; x`, `&& x`, `| sh`, `$(x)`, backticks, a line break) is covered only if OpenCode matches each command node of a line separately, which its documentation describes. `tests/ai/outcome-instructions.test.mjs` models the static rules under that assumption; it does not test OpenCode's parser.
- `--root <dir>` after `task` is allowed by that rule. It points the `task` command at the outcome ledger of another project folder. The command writes only outcome records (task id, result, test and review counts, a short redacted note) and needs no AI.
- Open risk, not verified: the rule contains a bare `--` token. For `pwsh` on Windows it was reported that some OpenCode builds skip the shell scan of a command (the scan that looks for paths outside the project) when the command has a bare `--`. It is not verified for OpenCode 1.18.3 with the WSL (bash) launcher or for 2.5.1. If this matters for you, remove the rule from `.opencode/agents/orchestrator.md` and let a role with a shell run the `task` commands.

## Providers and data

- `allowedProviders` of a profile is an allow list of those who may receive the session context. The OpenCode configuration contains `enabled_providers` only with them (minus those switched off by settings). The `enabled_providers` array in `.opencode/opencode.jsonc` replaces the array of the project (`real`).
- Side effect: while the generated files exist, `enabled_providers` also hides other providers (`opencode`, `openrouter`, `ollama` and others) from the plain `opencode` in this repository. The limit is lifted by `ai-agent uninstall --yes` or by deleting the generated `opencode.jsonc` files (the root one and `.opencode/opencode.jsonc`).
- Third-party providers from the `blocked` list (`openrouter`, `opencode`, `opencode-go`, `ollama`) are not enabled by the manager. A provider cannot be both allowed and blocked (a `validate` error). `providers --check` marks connected blocked providers as `(connected, ignored)`.
- There are no paid third-party providers by default. Adding a provider needs an explicit decision of the owner (editing the registries and the profile), not an automatic opening by the manager.
- The manager sends no requests to providers to check health (no synthetic probes): the only request is the real work of the user.
- `AI_*` parameters control only the manager and do not open new providers: `AI_OPENAI_ENABLED=true` only lifts a local disable of a provider, while the provider itself must be in `allowedProviders` of the profile.

## Generated files

- A file is considered generated only if its first line is the marker `// ai-agent-manager:generated - do not edit by hand.` (leading spaces are allowed). A user file that only quotes the marker somewhere later is considered foreign: it is neither overwritten nor deleted (`unit`, `hardening.test.mjs`).
- A foreign file without the marker is never overwritten. If `.opencode/opencode.jsonc` turns out to be foreign, `apply`, an interactive `run` and a supervised run end with an error ("the profile limits cannot be enforced"), because without it the profile limits would not apply; `--force` in `apply` does not force the overwrite of a foreign file (`unit`, `apply.test.mjs`).
- The root `opencode.jsonc` is written only by `install` and `apply`; `use`, `provider` and supervised runs do not change it (`unit`, `apply.test.mjs`: "writeRoot false leaves the tracked root file alone"). By the current code (`not run`) the pre-check of an interactive `run` in `cli/run.mjs` calls `applyConfiguration` without `writeRoot: false`.

## OpenCode launch

- The modes `native`, `node` and `wsl` start the program directly, without a shell; in the `wsl` mode arguments go through `wsl.exe -e` unchanged.
- The `shell` mode (`.bat`/`.cmd` that is not a WSL wrapper) starts `cmd.exe`, so arguments with the characters `"`, `&`, `|`, `<`, `>`, `^`, `%` or a line break are rejected with a message that advises to give the real OpenCode executable or a WSL wrapper (`unit`, `launcher.test.mjs`).
- The search for `opencode` on POSIX runs as `sh -c 'command -v "$1"' sh opencode`: names are not substituted into the command string.

## Safe stop

`Ctrl+C` (`SIGINT`) or `SIGTERM` during a supervised run: the supervisor cancels the sessions, stops `opencode serve` (in WSL additionally `pkill -f "opencode serve --port <port>"` for exactly this port) and ends with exit code 4, and `session.json` gets the status `stopped`.

## Supervised mode server

The server is the standard `opencode serve`, started only in supervised runs and stopped at the end. In `lite` mode the manager starts no server.

- Address: `127.0.0.1` (loopback), a free port. `openCode.serverHostname` / `AI_OPENCODE_SERVER_HOST` must be loopback; otherwise the run is rejected, except with `AI_OPENCODE_ALLOW_REMOTE_BIND=1`. This is for tests only and not for shared settings; `validate` warns about a non-loopback address (`fake`, `supervisor.test.mjs`).
- Access: a random password for every run (`OPENCODE_SERVER_PASSWORD`), passed to the process through the environment (in WSL through `WSLENV`) and stored nowhere.
- After a successful readiness check the supervisor checks once more that its own child server process is alive: if it ended and a foreign process answers on the port, the run ends with an error (`not run`: there is no separate test). If the wait time runs out or the process ended earlier, the child process is stopped before the error (in WSL also `pkill` by port). The client uses the same loopback address as the bind; the readiness path comes from the adapter.
- The event stream is opened before the prompt is sent; if the stream did not open, the prompt is not sent.
- `session.json` is taken atomically (status `starting`, `pid`, `os`), so a second run on the same project while the first is alive is refused. A new run starts a clean record.
- There are no additional listening ports, Docker, services, daemons or new dependencies.
- The `supervised` mode does not widen role permissions: permission requests are rejected, not approved automatically.

## Web panel

The panel is off by default (`web.enabled=false`) and runs on demand only (`ai-agent web start`). Details: [web-panel.md](web-panel.md).

Threat model. The panel is a single-user local tool. The token and the checks of the `Host` and `Origin` headers protect against other web pages that your browser opens and against DNS rebinding. They do not protect against another operating-system account on the same computer: the token is embedded in the `index.html` that the panel serves on the loopback address, so any local user who can reach that address can read it and then call the write endpoints. Do not run the panel on a computer with accounts you do not trust, and do not forward its port to another machine.

- It binds to loopback only (`127.0.0.0/8`, `::1`, `localhost`); another address is rejected at start. This restriction cannot be switched off by a setting.
- A request whose `Host` header does not match the address and the port of the panel is rejected (protection against DNS rebinding).
- Every `POST` needs the header `X-AAM-Token` with the token of this run, a correct `Origin` (when sent) and `Content-Type: application/json`. The token is embedded only in the `index.html` that the panel itself serves; no CORS headers are sent. The token is stored in `.opencode/runtime/web.json` (permissions `0600`, ignored by Git).
- The request body is up to 64 KiB, JSON only. No endpoint accepts a file path, a command or a URL; settings keys are a fixed list.
- No endpoint returns environment values, API keys, authorization files, prompts or file contents; for providers and models only identifiers are returned.
- `stats clear` and `slots clear` need the field `confirm: "yes"`; the interface asks twice.
- Live updates. `GET /api/events` is a read-only Server-Sent Events stream on the same loopback server. It needs the header `X-AAM-Token`, the `Host` check, the `Sec-Fetch-Site` rule and the `Origin` check; a missing or wrong token, a foreign host, another site or a token in the query string answers 403, and the token is never read from a URL, a cookie or a form. It sends only the names of changed topics and counters, never a record, a path, a token or file content, and it is limited to 8 open streams. The panel learns about OpenCode only from the files that the plugin, the supervisor and the commands already write; it cannot subscribe to your OpenCode process, and an event never starts an AI request or an `opencode` process. Details: [web-panel.md](web-panel.md#live-updates).
- The panel sends no telemetry and makes no outbound requests, except to the local OpenCode CLI that the manager already uses.
- The panel does not widen provider or profile permissions: it calls the same checks as the command line (`provider enable|disable`, `use`, `assign`). It does not bypass the locks of `AI_STATS` and `AI_WEB_ENABLED`.
- `stop` stops the panel with a request that carries the token and does not kill processes by pid; foreign processes on the port are not touched.
- `web start` and `web open` take the lock `.opencode/runtime/web.start.lock`, so two commands that run at the same time start one panel, not two.
- `web.json` is trusted only when its `host` is a loopback address and its `url` matches `http://<host>:<port>` (with the port of the file). Otherwise the file is treated as stale, and the token in it is never sent anywhere.

## Git integration and bootstrap

- The bootstrap `.opencode/ai-agent-bootstrap.mjs` imports only `node:*`, never downloads a "latest" version, does not run a script it did not verify and installs no Git hooks. Before writing it verifies the commit, the tag, the version, the name and the sha256 of every managed file; any mismatch stops the run.
- For `git clone` only `https`, `ssh` and scp-like addresses (and, with `--remote`, an existing local folder) are accepted; passwords and query strings are stripped from the address and hidden in messages, and an ssh user name is kept. Git runs with hooks and `core.fsmonitor` off, with the `ext` transport blocked and the `file` protocol limited. A cache entry that fails verification is never deleted automatically. `AI_AGENT_ALLOW_FILE_PROTOCOL` exists for tests only; do not set it. A managed block in the host's `.gitattributes` keeps the bootstrap and the lock file on LF line endings.
- `git untrack --yes` saves a backup, creates no commit and deletes no files from disk. Details: [git-integration.md](git-integration.md).
- The chart library in `scripts/ai/web/public/vendor/chart.umd.js` is third-party code (MIT licence) with its own licence notice next to it. It is Chart.js 4.6.3 (see `THIRD-PARTY.md` in the same folder). The AI Advisor sends only an allowlisted aggregate payload to a model of your choice, on your action only, from an empty temporary directory. Since v0.2.3 the call uses your real global OpenCode configuration, plugins and login, so providers that you defined globally work. Safety comes from the controls with the highest precedence, not from hiding your configuration: a per-run agent with every permission and tool denied, an inline configuration with a top-level deny, every MCP server switched off by name, `OPENCODE_DISABLE_PROJECT_CONFIG=1`, and the inherited `OPENCODE_*` configuration variables and the manager's `AI_*` variables removed. What remains open: your global `AGENTS.md` still reaches the model, a plugin that rewrites the configuration after it loads can undo the controls, and a machine-wide managed configuration (`/etc/opencode`) is not changed. Providers defined only by the project's OpenCode files are not passed at all unless you switch on `advisor.projectProviders`; then an entry is passed only when its credentials are `{env:...}` or `{file:...}` references and it passes the other checks. Before the request the manager verifies with `opencode debug agent` that the agent has no tools, and the event stream is checked for tool events (`advisor-unsafe`); if the configuration or the model list cannot be read, the run is refused (`environment-unavailable`). Credential-like variables of the environment (`*_TOKEN`, `*_SECRET`, `*_PASSWORD`, `GITHUB_*`, `AWS_*` and similar) are removed from the child process, and the OpenCode session of the advisor is deleted afterwards ([advisor.md](advisor.md)). Applying a proposal refuses while `AI_ROLE_OVERRIDES` is set and restores the backup on any failure. The prompts of the install, update and remove instructions never run code that is not verified: they take the manager only from a verified, annotated release tag that is reachable from `main`.

## What `install --from` trusts

- The clone given in `--from` is trusted code: you run its CLI. Use a clone at a release tag.
- Only `scripts/ai`, `.opencode/plugins`, `.opencode/config`, `.opencode/profiles`, `.opencode/agents`, `tests/ai` (with `--with-tests`) and the lock file are written. A manifest, lock file or backup journal with a path outside these folders is rejected (exit code 2).
- Symbolic links and local files (`.env*`, `*.log`, `*.tmp`) are not copied; from a Git clone only tracked files are taken.
- A rollback (`--rollback`) does not touch files changed after the installation without `--force`; before `--force` their content is saved in `rollback-<stamp>`.
- The lock file gets the `remote` address without credentials and only for `http(s)`, `ssh`, `git@`; a local path is not recorded.

## What the plugin reads and writes

The plugin `.opencode/plugins/ai-agent-manager.js` runs inside the OpenCode process.

| Reads                                                                                                                                                                                                                                                                                                     | Writes                                                                                                                                       |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| OpenCode events: `message.updated`, `session.error`, `session.status`, `message.part.updated` (error class, provider, model, session id, tokens, duration); tool names and file paths in `tool.execute.before` (`task`, `edit`, `write`, `apply_patch`); settings (`defaults.json`, `local.json`, `AI_*`) | only `.opencode/runtime/`: `state.json`, `log.jsonl`, `slots.json`, `leases.json`, `stats.jsonl` (by default; not written with `AI_STATS=0`) |

The plugin reads events through `normalizeEvent` and `describeToolCall` of the adapter and deduplicates the error of an assistant message and the `session.error` of one failure by message id. It does not change models, permissions or files outside `.opencode/runtime/`. Its only influence on agents is waiting or an error in `tool.execute.before` for `task` (the agent limit) and for `edit`/`write`/`apply_patch` (the file lease); an error of the plugin in these hooks does not block the tool and is only logged. Inside the supervised server the recording of provider failures is switched off (`AI_AGENT_SUPERVISED=1`); slots, leases and statistics work. Plugin errors are logged as `plugin-error` and do not interrupt OpenCode.

Statistics (`stats.jsonl`) contain only: time, kind of record, project (directory name), session ids, agent, provider and model, token counters, duration, retry number, error class and code, and the model pair of a switch. They contain no prompts, responses, headers, files, paths, credentials or cost; text fields are redacted and truncated. Statistics are on by default; `AI_STATS=0` stops the records. The age (`AI_STATS_RETENTION_DAYS`) and the size (`AI_STATS_MAX_MB`) are limited. The export (`stats export`) and the web panel API return the same fields. More: [statistics.md](statistics.md).

## How the manager handles files

| Action                                       | What changes                                                                                                                                                                                                   |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apply`, `use`, `provider`, `run`, `install` | `.opencode/opencode.jsonc` (only with the marker), `.opencode/local.json` (`use`, `provider`), `.opencode/runtime/`; the root `opencode.jsonc` (only with the marker) is written only by `install` and `apply` |
| `install`                                    | the block in `.gitignore`, the script `ai-agent` in `package.json`                                                                                                                                             |
| `uninstall --yes`                            | removes only files with the marker in the first line, known state files and `runtime/` (if empty); the `.gitignore` block stays while `local.json` or foreign files in `runtime/` exist                        |

## Known limitations

| Limitation                                                                                                                                                                                                                                          | Level                       |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------- |
| Taking over a stale lock file has a small race window: a state update can be lost                                                                                                                                                                   | info                        |
| `status` and `doctor` do not show per-task provider exclusions (they live in the supervisor memory) and do not take `--escalate` into account                                                                                                       | info                        |
| State files writable by another local user allow marking a provider open; the protection is permissions `0600` (best effort on Windows)                                                                                                             | info                        |
| `apply --force` and `install --force` skip the registry check                                                                                                                                                                                       | info                        |
| `apply`, `use`, `install` and a `lite` run always generate the configuration with the default adapter `opencode-v1`; the adapter choice by version applies only in supervised runs, and another major version is rejected by the version check      | info                        |
| There is no environment variable for `openCode.adapter`                                                                                                                                                                                             | info                        |
| `AI_OPENCODE_ALLOW_REMOTE_BIND` is for tests only and is not shown in `status` and `doctor`                                                                                                                                                         | info                        |
| The supervisor restarts the OpenCode server when the generated overlay changes (about 4-5 s, `real`)                                                                                                                                                | info                        |
| A launch through `.bat`/`.cmd` that is not a WSL wrapper is limited (see "OpenCode launch")                                                                                                                                                         | info                        |
| An interactive session (`lite`) is only recorded by the plugin; there is no automatic switching on the fly                                                                                                                                          | design limit                |
| The forms of `message.part.updated` for tools were checked against a fake server only                                                                                                                                                               | UNVERIFIED                  |
| Native Linux and macOS were not run (only Windows + WSL Debian was checked)                                                                                                                                                                         | not run                     |
| The resources of `opencode serve` were measured once on this computer (`real`, manual measurement): about 290 MB RSS, about 3.6 s CPU in the first 12 s of start, about 2% CPU idle; no processes were left after stop. There is no repeatable test | info                        |
| While the generated files exist, `enabled_providers` limits the providers for the plain `opencode` in the repository too                                                                                                                            | lifted by `uninstall --yes` |

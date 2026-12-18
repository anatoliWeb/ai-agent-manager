# Tasks

Every task is ticked only with evidence (cycle AAM-01, the cycle report). Evidence kinds: `unit` (pure logic), `fake` (a fake OpenCode server that speaks the verified protocol), `real` (real OpenCode 1.18.3 with a local mock provider, or a read-only OpenCode command), `not run`. Final run of 2026-12-18: `node --test tests/ai/*.test.mjs` 319 of 319 (`unit` + `fake`), `AI_INTEGRATION=1 node --test tests/ai/integration.test.mjs` 11 of 11 (`real`), `ai-agent doctor` 12 ok / 0 warn / 0 fail (`real`).

## 1. Audit and verified facts

- [x] 1.1 (done 2026-12-18; `real`: installed OpenCode 1.18.3 behind WSL, V1 schema only, providers and models listed, `docs/ai-agents/verification.md`) **[P1 · ops · dep: none]** Audit the repository, the installed OpenCode, its configuration layers, providers, models and agents. Acceptance: the facts are in the cycle report and `docs/ai-agents/verification.md` with the command or document behind each; nothing is guessed.
- [x] 1.2 (done 2026-12-18; `real`: mock-provider experiments for merge order, plugin loading, silent retries, subagent failure, SSE events, abort, `prompt_async`; unverified items are marked) **[P1 · ops · dep: #1.1]** Verify with a local mock provider how OpenCode 1.18.3 merges agent and overlay configuration, loads plugins, reports provider errors, retries and fails a subagent. Acceptance: a result table in `docs/ai-agents/verification.md`; every unverified item is marked `UNVERIFIED`.

## 2. Registries, roles and profiles

- [x] 2.1 (done 2026-12-18; `unit` + `real`: all six aliases are listed by `opencode models`; four third-party providers are blocked) **[P1 · ops · dep: #1.2]** Create the model, provider and defaults registries. Acceptance: six aliases map to model ids that `opencode models` lists; blocked third-party providers are listed; one file replaces a model.
- [x] 2.2 (done 2026-12-18; `unit` + `real`: 14 role files without a model; read-only roles deny edits and writing shell patterns, checked with `opencode debug agent`) **[P1 · ops · dep: #1.2]** Create the agent registry and the role files for the active roles, with minimal permissions for audit and review roles. Acceptance: no role file names a model; reviewer, security and auditor roles deny edits.
- [x] 2.3 (done 2026-12-18; `unit`: matrix of the standard reproduced for all five profiles, single-provider profiles never resolve to the other provider) **[P1 · ops · dep: #2.1, #2.2]** Create the profiles `hybrid`, `gpt-only`, `claude-only`, `economy`, `quality`. Acceptance: the matrix of the standard is reproduced; `gpt-only` and `claude-only` resolve to one provider only.
- [x] 2.4 (done 2026-12-18; `unit`: about 30 mutations in `registry.test.mjs`) **[P1 · ops · dep: #2.3]** Implement the registry validator. Acceptance: tests for an invalid profile, an unknown alias, a model key in a role file, a missing role file and a provider outside the profile.

## 3. Core logic

- [x] 3.1 (done 2026-12-18; `unit`: all profiles with both providers up, one down and both down, reviewer independence) **[P1 · ops · dep: #2.4]** Implement the router (candidate chain, effective profile, reviewer independence). Acceptance: unit tests for all five profiles with both providers up, one down and both down.
- [x] 3.2 (done 2026-12-18; `unit`: table of 31 error shapes, project errors are not provider errors) **[P1 · ops · dep: #1.2]** Implement the error classifier. Acceptance: tests for quota, rate limit, auth, model unavailable, network, timeout, server, context overflow and a project error that must not change health.
- [x] 3.3 (done 2026-12-18; `unit` + `fake` + `real`: no GPT-Claude-GPT loop, no request to an open provider, recovery on the next run) **[P1 · ops · dep: #3.1, #3.2]** Implement provider health with circuit breaker, cooldown, half-open probe and per-task retry limits. Acceptance: tests for no `GPT → Claude → GPT` loop, no request to an open provider, recovery on a boundary.
- [x] 3.4 (done 2026-12-18; `unit`: eight concurrent writers, redaction of token shapes, rotation) **[P1 · ops · dep: #1.1]** Implement atomic state with a lock, the redacted JSONL log and the session record. Acceptance: a concurrency test with several writers and a redaction test with token-like fake values.
- [x] 3.5 (done 2026-12-18; `unit` + `real`: V1 keys only, accepted by OpenCode, `enabled_providers` array replaces the project one) **[P1 · ops · dep: #3.1]** Implement the OpenCode config renderer (V1 keys, `enabled_providers`, `agent.<id>.model` and `variant`, marker, no overwrite of a foreign file). Acceptance: snapshot tests and a real `opencode debug agent` check.

## 4. Command line

- [x] 4.1 (done 2026-12-18; `unit` + `real`: commands exercised on a temp copy and on this repository, `status` shows every required field) **[P1 · ops · dep: #3.5]** Implement `status`, `profiles`, `agents`, `models`, `providers`, `use`, `provider enable|disable`, `apply`, `validate`. Acceptance: tests over a temporary repository copy; `status` shows every required field.
- [x] 4.2 (done 2026-12-18; `unit`: second install changes nothing, uninstall keeps foreign and local files) **[P1 · ops · dep: #4.1]** Implement `install` and `uninstall`. Acceptance: a second install changes nothing; uninstall removes only marked files.
- [x] 4.3 (done 2026-12-18; `real`: 12 ok, 0 warn, 0 fail on this machine) **[P1 · ops · dep: #4.1]** Implement `doctor`. Acceptance: reports version range, providers, missing registry models, plugin and ignore state; verified against the real installation.

## 5. Supervision and recovery

- [x] 5.1 (done 2026-12-18; `fake` + `real`: 401, endless 429, hang and permission request, same session continued on the other provider) **[P1 · ops · dep: #3.3, #4.1]** Implement the supervisor and the OpenCode launcher for Windows (WSL wrapper) and Linux. Acceptance: mock test where the main agent's provider returns 429 and the run continues on the other provider in the same session.
- [x] 5.2 (done 2026-12-18; `fake` + `real`: resume after cooldown and after a dead supervisor, recorded markers reach the continue prompt, a second run is refused while one is active; exactly-once of side effects is not claimed, the agent is told to inspect the working tree) **[P1 · ops · dep: #5.1]** Implement `resume` with working-tree and marker checks. Acceptance: test that a recorded side effect is not repeated and that an interrupted cycle is resumed once.
- [x] 5.3 (done 2026-12-18; `real`: the plugin records the failure of a plain `opencode run`; an interactive TUI session was not run and is documented) **[P1 · ops · dep: #1.2, #3.4]** Implement the OpenCode plugin that records provider errors of interactive sessions. Acceptance: an `opencode run` against the mock provider produces a state record; behavior in an interactive TUI is documented as `not run` unless run.
- [x] 5.4 (done 2026-12-18; `fake` + `real`: the failure is charged to the subagent's provider, an unknown subagent model charges nobody) **[P1 · ops · dep: #5.1]** Verify subagent failure. Acceptance: mock test records the failure against the subagent's model; if OpenCode does not expose it, the limit is documented.

## 6. Tests

- [x] 6.1 (done 2026-12-18; the table of 30 scenarios with test names and kinds is in `docs/ai-agents/testing.md`; partly covered: 12, 15, 17 (only unit), 18, 22, 27; not run: native Linux and macOS) **[P1 · ops · dep: #5.2]** Cover the 30 required scenarios. Acceptance: a table in `docs/ai-agents/testing.md` maps each scenario to a test or marks it `not run` with the reason.
- [ ] 6.2 (partly done 2026-12-18: the committed files extracted with `git archive` into a clean directory pass 323 of 323 plus `validate` and `status`; native Linux and macOS runs are `not run`, WSL Debian has no Node) **[P1 · ops · dep: #6.1]** Run the whole suite from a clean checkout and on Linux. Acceptance: output recorded; Linux run is `real` through WSL or `not run`.
- [x] 6.3 (done 2026-12-18: `eslint .`, `prettier --list-different .`, secret scan 0 findings, markdown check 0 problems, `git diff --check` clean) **[P1 · ops · dep: #6.1]** Run the repository checks (lint, format, secret scan, markdown, OpenSpec). Acceptance: all exit 0 or the failure is explained and unrelated.

## 7. Security

- [x] 7.1 (done 2026-12-18; an independent read-only audit found no high finding; four medium and several low findings were fixed and covered by `tests/ai/hardening.test.mjs`; accepted limits are in `docs/ai-agents/security.md`) **[P1 · security · dep: #6.1]** Review secrets, permissions, logs, destructive commands, provider limits and data handling. Acceptance: a written review with findings and fixes; no secret in Git history of this change.

## 8. Documentation

- [x] 8.1 (done 2026-12-18: 12 documents in `docs/ai-agents/`; the examples of command output were first reproduced from code by the documentation agent and checked by the coordinator against real `validate`, `status` and `doctor` runs) **[P1 · ops · dep: #6.1]** Write the Ukrainian documentation set in `docs/ai-agents/`. Acceptance: all sections of the required list exist; commands in it were run.
- [x] 8.2 (done 2026-12-18: `standardVersion` 1.0.0 in `.opencode/config/defaults.json`, `docs/ai-agents/CHANGELOG.md`, `doctor` prints the version) **[P1 · ops · dep: #8.1]** Add the standard version and `CHANGELOG`. Acceptance: version file and changelog exist; `doctor` reports the version.

## 9. Integration and acceptance

- [x] 9.1 (done 2026-12-18: `openspec validate --all --strict` 35 passed, 0 failed; registers regenerated, `--check` clean) **[P1 · ops · dep: #7.1, #8.2]** Run `openspec validate --all --strict` and the register check. Acceptance: exit 0.
- [x] 9.2 (done 2026-12-18; an independent review by `openai/gpt-6.3-astra` found two blockers and several major issues; all were fixed and re-tested) **[P1 · ops · dep: #9.1]** Independent final review by a stronger available model with read-only permissions. Acceptance: findings recorded and fixed or listed as limits.
- [x] 9.3 (done 2026-12-18: six local commits in logical groups (change, registries and roles, core and CLI, tests, review fixes, documentation), no force push, nothing pushed; nothing was pushed without the owner's permission) **[P1 · ops · dep: #9.2]** Commit in logical groups without unrelated work and without a force push. Acceptance: `git status` is clean for this change; no push without permission.

## 10. Next cycle (planned, not implemented)

- [ ] 10.1 **[P2 · research · dep: #6.2]** Run the manager natively on Linux and on macOS (Node on the host, OpenCode without the WSL wrapper). Acceptance: `ai-agent doctor`, `test:ai` and one supervised run against the mock provider pass; results recorded.
- [ ] 10.2 **[P3 · design · dep: #9.3]** Optional web panel, off by default and enabled through ENV, reading the same state files. Acceptance: a design note; no panel in this change.
- [ ] 10.3 **[P3 · design · dep: #9.3]** Extended statistics (beyond the minimal statistics of #11.5). Acceptance: a design note.
- [ ] 10.4 (plan and file list done in #11.9; the repository itself is not created) **[P3 · ops · dep: #9.3]** Create the separate repository with a versioned update path and `ai-agent install --from`. Acceptance: the repository exists, passes its tests and one project is connected with the documented steps.
- [ ] 10.5 **[P2 · ops · dep: #9.3]** Adapter for the next OpenCode generation when the owner installs one. Acceptance: a new adapter file, its tests, and a real run; OpenCode is never upgraded by the manager.
- [ ] 10.6 **[P2 · ops · dep: #5.3]** Observe the plugin in a real interactive TUI session and measure whether a switch in flight is possible. Acceptance: recorded result; documentation adjusted.

## 11. Cycle AAM-02: minimal working version

- [x] 11.1 (done 2026-12-18: the report of AAM-01 archived with SHA-256, checkpoint recorded, the cycle report cleared once) **[P1 · ops · dep: #9.3]** Close the previous cycle and open the new one. Acceptance: archive, checkpoint and one clearing recorded.
- [x] 11.2 (done 2026-12-18: the existing OpenSpec, 33 tasks, was read; nothing already done was repeated; a new capability `agent-concurrency-and-usage` was added to this change instead of a new change) **[P1 · design · dep: #11.1]** Audit the current implementation against the owner's brief. Acceptance: gaps listed; no duplicate tasks.
- [x] 11.3 (done 2026-12-18: `scripts/ai/lib/slots.mjs`, plugin hooks `tool.execute.before` for `task`, `edit`, `write`, `apply_patch`, `ai-agent slots`; verified against a real OpenCode: three parallel `task` calls with `AI_MAX_AGENTS` 3 and 2, one lease conflict for `edit` and for `apply_patch`; unit `tests/ai/slots.test.mjs` and `plugin.test.mjs`) **[P1 · dev · dep: #11.2]** Limit of active agents (ENV, default 5 including the coordinator), FIFO queue with a bounded wait, release on every end path, and file leases against concurrent edits. Acceptance: limit and conflict tests pass in unit and real runs.
- [x] 11.4 (done 2026-12-18: `ai-agent assign`, `AI_ROLE_OVERRIDES`, `disabledProviders` and `enabledEnv` in `providers.json` replace vendor flags; no vendor name remains in `scripts/ai`; old local flags are migrated; `tests/ai/assign.test.mjs`, `portability.test.mjs`) **[P1 · dev · dep: #11.2]** Manual and automatic role assignment, and a core not tied to GPT or Claude. Acceptance: tests pass; the core sources contain no vendor name.
- [x] 11.5 (done 2026-12-18: `scripts/ai/lib/stats.mjs`, `ai-agent stats`; ENV-only switch, retention and size limits, no cost; unit `tests/ai/stats.test.mjs`; real run: one record per completed message, 429 gives a retry record, 401 an error record, no file when off) **[P1 · dev · dep: #11.2]** Minimal usage statistics from OpenCode metadata. Acceptance: records, limits, CLI and the off state are tested; no invented value.
- [x] 11.6 (done 2026-12-18: all `AI_*` manager settings are forwarded to the plugin through `WSLENV` by the launcher; `docs/ai-agents/commands.md`, `README.md`, `security.md`, `testing.md`, `verification.md`, `CHANGELOG.md`, `standardVersion` 1.1.0) **[P1 · ops · dep: #11.3]** ENV settings, forwarding to the plugin in WSL and documentation. Acceptance: documents match the code and a real run.
- [x] 11.7 (done 2026-12-18: unit 413 of 413 in about 34 s; real OpenCode with the mock provider 18 of 18 in about 284 s: 11 supervisor scenarios plus 7 plugin scenarios) **[P1 · ops · dep: #11.3, #11.5]** Run the unit and the real integration tests. Acceptance: output recorded; no paid request.
- [x] 11.8 (done 2026-12-18: an independent read-only review found 4 blockers and 10 major issues; blockers and the majors that affect safety were fixed and re-tested: ENV-only statistics, slot ticket identity and cancellation, migration of old provider flags, locking of statistics, forwarding of the settings in lite, an allowlist of forwarded names, validated numeric settings, symlinks, atomic multi-file leases, isolated handlers; the remaining limits are in `README.md`) **[P1 · ops · dep: #11.7]** Independent final review. Acceptance: findings fixed or listed as limits.
- [x] 11.9 (done 2026-12-18: `scripts/ai/manifest.json`, `docs/ai-agents/extraction.md`, `tests/ai/portability.test.mjs`; the repository is not created and `ai-agent install --from` is not implemented) **[P2 · ops · dep: #11.4]** Prepare the extraction: file list, general versus project-specific code, the simplest way to connect it. Acceptance: manifest checked by a test; plan documented.
- [x] 11.10 (done 2026-12-18: local commits in logical groups; nothing pushed) **[P1 · ops · dep: #11.8]** Commit locally without push. Acceptance: clean `git status` for this change.

# Universal AI Agent Manager

## Why

Development agents in OpenCode are tied to whatever model each session happens to select. A provider outage, a quota limit or an expired login stops the work, and there is no single place that says which role runs on which model. The repository needs one provider-independent standard that assigns models to roles through profiles, survives the failure of one allowed provider, and can be copied unchanged into other repositories.

This is development tooling only. It does not add AI to a product and does not touch product behavior.

## What Changes

- Add provider-independent role definitions (`.opencode/agents/<id>.md`) without model identifiers, a model alias registry, a provider registry, shared defaults and five base profiles (`hybrid`, `gpt-only`, `claude-only`, `economy`, `quality`) under `.opencode/`.
- Add a dependency-free Node manager (`scripts/ai/`, command `ai-agent`) that validates the registry, resolves the effective model of every role, writes a local OpenCode configuration overlay, tracks provider health with a circuit breaker and cooldown, and records every switch in a redacted local log.
- Add a headless supervisor (`ai-agent run --headless`, `ai-agent resume`) that runs OpenCode, classifies provider errors from its JSON event stream, switches the main agent to the next allowed model and resumes the same session without repeating finished work.
- Add an OpenCode plugin that records provider errors of interactive sessions into the same local state.
- Cycle AAM-02: bound the active agents (including the coordinator, ENV), queue extra subagents, protect files from concurrent edits, add minimal statistics from OpenCode metadata (ENV, retention and size limits, CLI only, no cost), manual role assignment, provider independence from GPT and Claude in code, and a file list for a later separate repository.
- Add tests (mock-provider and unit), Ukrainian documentation (`docs/ai-agents/`), a version stamp and a changelog of the standard.

## Capabilities

### New Capabilities

- `agent-profiles-and-registry`: roles, model aliases, providers, profiles and configuration layering.
- `provider-failover-and-recovery`: error classification, circuit breaker, fallback, recovery and session resume.
- `agent-manager-cli`: the `ai-agent` commands, local state, logging and installation.
- `agent-concurrency-and-usage`: active-agent limit and queue, file leases, minimal usage statistics, `slots`, `stats` and `assign` commands.

## Impact

- New files only: `.opencode/**` (shared part), `scripts/ai/**`, `tests/ai/**`, `docs/ai-agents/**`, `opencode.jsonc` (generated, marked, never overwrites a foreign file).
- Small edits: `.gitignore`, `.prettierignore`, `eslint.config.mjs`, `package.json` (scripts), the host project's docs index and changelog.
- No dependency is added.

## Out of Scope

Product features, a third-party paid provider, a database or a service, a Docker container, global operating-system changes, automatic rollback of user changes, and any claim that OpenCode 1.x has a built-in provider fallback.

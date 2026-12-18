# Release v0.2.0

## Why

v0.1.0 is a working engine, but a host project has to commit about eighty manager files, statistics are off and invisible, there is no way to see the state without the terminal, and only the Ukrainian documentation is complete. v0.2.0 closes these gaps without turning the manager into a product of its own.

## What Changes

- English and Ukrainian localization of the command line, the documentation and the web panel.
- Statistics are on by default (`AI_STATS=0` turns them off), deduplicated by message id, filterable by period, project, agent, model, provider, session and task, and exportable.
- An optional local web panel (`ai-agent web start|stop|status|open`) on a loopback address with an automatic free port.
- A layered configuration with separate local user overrides, a visible source for every value and locks that the panel cannot bypass.
- Pinned Git integration of host projects: the host commits the lock file, a small bootstrap script and its own agents and settings; the universal engine is restored from the pinned version and is ignored by Git.
- Task outcomes recorded explicitly, performance analytics (success rate, tokens and time per task), deterministic model recommendations and a savings simulator, shown as charts in the panel.
- An optional AI Advisor page: a model chosen from the OpenCode models proposes role assignments that the user previews, confirms, applies and can roll back.
- Universal install prompts `prompts/INSTALL.en.md` and `prompts/INSTALL.uk.md`.
- Release v0.2.0 and the update of the first host project.

## Impact

- `scripts/ai/lib/context.mjs`: new settings layer (overrides) and defaults. The v0.1.0 order (defaults, local file, environment) is unchanged for every existing key.
- New engine parts: `scripts/ai/lib/i18n`, `scripts/ai/lib/web`, `scripts/ai/web`, `.opencode/ai-agent-bootstrap.mjs`.
- `scripts/ai/manifest.json` gets the groups `bootstrap` and `prompts`; the lock file gets the field `gitMode`.
- Migration: documented in `docs/updating.md`. A v0.1.0 host keeps `vendored` mode until `ai-agent git untrack --yes`.

## Out of Scope

Adaptive routing and any automatic optimization without the user, a central panel or shared statistics for several projects (each manager instance serves one project), cost or subscription accounting, a new OpenCode adapter, a global limit for several coordinators, an npm package, a licence file without the owner's decision.

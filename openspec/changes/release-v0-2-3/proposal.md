# Release v0.2.3

## Why

v0.2.2 works, but three things block daily use. A host that uses the Git submodule still keeps an ignored copy of the whole engine next to the submodule, which duplicates code and means two active integrations. The AI Advisor runs with an isolated configuration and cannot use providers that exist only in the user's global OpenCode configuration. OpenCode Desktop 2.5.1 (a 2.x generation) and the interactive TUI were never verified against the manager.

## What Changes

- Git submodule integration without a copy of the engine (`gitMode: submodule`): the host tracks `.gitmodules`, the pinned submodule commit, the lock file, a minimal bootstrap and a minimal plugin launcher; the engine runs from the submodule and works in the context of the host root. `pinned` and `vendored` stay as alternatives; only one mode is active in one project.
- The AI Advisor uses the providers, plugins and authorization of the user's real OpenCode configuration while it stays tool-less in an empty working directory.
- A verified compatibility statement for OpenCode CLI 1.x, OpenCode Desktop and CLI 2.x and the interactive TUI, and the smallest adapter change that the evidence supports.
- Statistics and task outcomes verified on real sessions; a documented way for the coordinator to record outcomes next to OpenSpec tasks.
- Small technical debt: lint findings, hung subagent and slot checks, host test globs.

## Impact

`scripts/ai/lib/context.mjs` (root detection), `install-from.mjs`, `install.mjs`, `git-integration.mjs`, `uninstall-managed.mjs`, the bootstrap, `advisor/model.mjs`, the adapter folder, documentation and prompts. Existing `vendored` and `pinned` hosts keep working unchanged.

## Out of Scope

New large subsystems, cost analytics, forcing an OpenCode upgrade, a licence without the owner's confirmation.

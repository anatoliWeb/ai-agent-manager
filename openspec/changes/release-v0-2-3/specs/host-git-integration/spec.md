## ADDED Requirements

### Requirement: Submodule integration without an engine copy

In mode `submodule` a host SHALL keep the manager as a Git submodule at a pinned commit and SHALL NOT keep a copy of the engine or of the manager tests. The host SHALL track `.gitmodules`, the submodule pointer, the lock file, the bootstrap, a minimal plugin launcher and its own agents, settings, `AGENTS.md` and OpenSpec. The managed ignore block SHALL NOT list the submodule path.

#### Scenario: Fresh install

- **WHEN** the installer runs from a registered submodule in a host without a lock file
- **THEN** the lock records mode `submodule`, no `scripts/ai` or `tests/ai` is created in the host, and the launcher re-exports the plugin of the submodule

#### Scenario: Copy mode with a submodule

- **WHEN** a registered submodule is installed with `--git-mode pinned`
- **THEN** the command refuses and explains that it would create two integrations

### Requirement: Project context from the submodule

The manager started from the submodule folder or from the host SHALL work in the context of the host root. Root detection SHALL skip a directory that is a submodule checkout of a parent project, and the engine SHALL NOT assume that it lives under the project root.

#### Scenario: Run from inside the submodule

- **WHEN** `ai-agent status` runs with the submodule folder as the current directory
- **THEN** it reports the settings, state and profile of the host project

### Requirement: Safe migration and rollback

Migrating a `pinned` or `vendored` host to `submodule` SHALL be a dry run unless confirmed, SHALL stop when an engine copy differs from the lock, SHALL back up what it removes, SHALL NOT commit and SHALL be reversible with `install --rollback`.

#### Scenario: Modified copy

- **WHEN** a copied engine file differs from the lock
- **THEN** the migration stops and changes nothing

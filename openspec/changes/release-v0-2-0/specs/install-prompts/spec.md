## ADDED Requirements

### Requirement: Short prompts for install, update and removal

The repository SHALL provide `prompts/INSTALL`, `UPDATE` and `REMOVE` instructions in English and Ukrainian, and the READMEs SHALL have a Quick Start where one or two lines point an OpenCode session at the file. The two languages SHALL describe the same steps in the same order, and no prompt SHALL name a specific project, operating system or absolute path.

#### Scenario: Language parity

- **WHEN** the step headings of an English prompt and its Ukrainian twin are compared
- **THEN** they have the same count and order

### Requirement: Verified source and pinned release

A prompt SHALL tell the agent to confirm that the instructions come from the official repository, to show the planned operations and get the user's go-ahead before any change, and to install or update the manager code only from a stable release tag that is reachable from `main` and whose manifest version equals the tag. A prompt SHALL NOT run unverified remote code, SHALL NOT use `--force` without asking and SHALL NOT push a host project without permission.

#### Scenario: Unverified tag

- **WHEN** the newest tag is not reachable from `main` or its manifest version differs
- **THEN** the agent stops and reports instead of installing it

### Requirement: Submodule as the recommended method

The recommended install SHALL add the manager as a Git submodule at the stable tag and run the installer from it; `install --from` with another local clone SHALL remain supported. The lock file SHALL record the submodule path, and the bootstrap SHALL initialise the submodule on a fresh clone and verify it against the lock before installing.

#### Scenario: Fresh clone of a host with a submodule

- **WHEN** the host is cloned without submodules and the bootstrap runs
- **THEN** the submodule is initialised, verified against the locked commit and checksums, and the engine is restored

### Requirement: Safe removal

`ai-agent uninstall --managed` SHALL print a plan unless `--yes` is given, SHALL remove only manager-owned files that still match the lock and generated configuration with the marker, SHALL keep modified files, project-owned files, `local.json` and foreign configuration, and SHALL optionally export the statistics before the runtime folder is removed.

#### Scenario: Modified managed file

- **WHEN** a managed file differs from the lock
- **THEN** it is kept and named in the output

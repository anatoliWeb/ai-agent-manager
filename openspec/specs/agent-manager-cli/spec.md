# agent-manager-cli Specification

## Purpose

Give one cross-platform command to inspect, validate, switch and run the agent configuration, usable on a fresh clone without global installation.

## Requirements

### Requirement: One command with the documented subcommands

The system SHALL provide `ai-agent` (through `node scripts/ai/ai-agent.mjs` and the npm script `ai-agent`) with `status`, `profiles`, `agents`, `models`, `providers`, `doctor`, `validate`, `use <profile>`, `provider enable|disable <provider>`, `assign`, `slots`, `stats`, `version`, `apply`, `install`, `run` and `resume`. The command SHALL run on Windows PowerShell and on Linux with no dependency beyond Node.js and OpenCode.

#### Scenario: Status output

- **WHEN** the user runs `ai-agent status`
- **THEN** it shows the configured profile, the effective profile, provider health, the model of every active role, models marked unavailable, the last switch reason, independent-review state and the active or interrupted cycle

#### Scenario: Switch profile

- **WHEN** the user runs `ai-agent use quality`
- **THEN** the local setting changes, the local overlay is regenerated, and no tracked file changes

### Requirement: Idempotent installation and clean removal

`ai-agent install` SHALL create only missing files and managed blocks, SHALL be repeatable without duplicates, and SHALL print what it skipped. `ai-agent uninstall` SHALL remove only files and blocks that carry the manager marker.

#### Scenario: Second install

- **WHEN** `ai-agent install` runs twice
- **THEN** the second run changes nothing

### Requirement: Doctor verifies the environment

`ai-agent doctor` SHALL report the OpenCode version and whether it is inside the tested range, the connected providers, which registry models OpenCode lists, whether the plugin directory and the overlay are in place, and whether runtime files are ignored by Git.

#### Scenario: Unknown OpenCode major version

- **WHEN** the installed OpenCode is outside the tested range
- **THEN** `doctor` warns and `apply` refuses to write version-specific keys unless forced

### Requirement: Safe local state

Runtime files SHALL live under `.opencode/runtime/`, SHALL be ignored by Git, SHALL be written atomically under a lock with stale detection, and SHALL tolerate several simultaneous sessions.

#### Scenario: Two writers

- **WHEN** two processes update the state at the same time
- **THEN** both updates are applied and the file stays valid JSON

### Requirement: Portability

The tracked part of the standard SHALL carry a version (`standard-version`) and a changelog, SHALL use no absolute path of a specific computer, and SHALL be updatable by copying the managed files.

#### Scenario: Fresh clone

- **WHEN** the repository is cloned on another computer
- **THEN** `ai-agent doctor`, `ai-agent validate` and `ai-agent use hybrid` work after the user connects their own accounts with `opencode providers login`

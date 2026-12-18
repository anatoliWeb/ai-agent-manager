## MODIFIED Requirements

### Requirement: Configuration layering

Manager settings SHALL be resolved from built-in values, the shared defaults, the local ignored file, environment variables and, last, the user overrides in the `overrides` block of the local file. Overrides SHALL cover a fixed list of keys, be written only by an explicit user action and never bypass a lock. Local overrides and runtime state SHALL NOT be tracked by Git. The manager SHALL NOT overwrite an `opencode.jsonc` that lacks the generated marker.

#### Scenario: Foreign configuration exists

- **WHEN** `ai-agent install` finds an `opencode.jsonc` without the marker
- **THEN** it leaves the file unchanged and prints how to merge by hand

#### Scenario: Environment value and override

- **WHEN** `AI_MAX_AGENTS=4` is set and the user runs `ai-agent config set maxAgents 2`
- **THEN** the effective value is 2, its source is `override`, and the environment variable is not modified

#### Scenario: v0.1.0 order is unchanged

- **WHEN** a v0.1.0 local file sets a key and the environment sets the same key
- **THEN** the environment value wins, as in v0.1.0

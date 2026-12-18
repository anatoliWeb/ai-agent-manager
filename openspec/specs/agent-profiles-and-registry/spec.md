# agent-profiles-and-registry Specification

## Purpose

Keep roles, models, providers and profiles in provider-independent registries so that changing a model or a provider edits one file and never a role instruction.

## Requirements

### Requirement: Role definitions are provider-independent

A role file under `.opencode/agents/` SHALL NOT contain a model identifier, a provider name or a reasoning level. Each active role in the agent registry SHALL have exactly one role file, an id, a description, duties, tools, permissions and an effort hint.

#### Scenario: A role file names a model

- **WHEN** `ai-agent validate` finds a `model:` or `variant:` key in a role file
- **THEN** validation fails and names the file

#### Scenario: A role has no file

- **WHEN** an active registry entry has no role file
- **THEN** validation fails and names the role

### Requirement: Models are referenced by alias through one registry

The system SHALL define the aliases `gpt-strong`, `gpt-standard`, `gpt-economy`, `claude-strong`, `claude-standard` and `claude-economy` in one registry that maps each alias to an OpenCode provider id, a model id, its supported variants and a tier. Profiles and roles SHALL reference aliases only.

#### Scenario: A model is replaced

- **WHEN** the model behind `claude-standard` changes
- **THEN** only the registry entry changes and every role that uses the alias gets the new model after `ai-agent apply`

#### Scenario: A model id is not available

- **WHEN** a registry model is missing from the models that the installed OpenCode lists
- **THEN** `ai-agent doctor` and `ai-agent models --check` report the alias and the missing id, and a run that reaches the missing model gets a `model_unavailable` error that marks only that model unavailable, after which the router picks a sibling alias of the same provider first

### Requirement: Five base profiles and custom profiles

The system SHALL ship the profiles `hybrid`, `gpt-only`, `claude-only`, `economy` and `quality` and SHALL load any other valid profile file from `.opencode/profiles/` without a code change. A profile SHALL declare its allowed providers and its failover mode.

#### Scenario: gpt-only never reaches Claude

- **WHEN** the configured profile is `gpt-only` and GPT is unavailable
- **THEN** the effective profile is `paused`, no role resolves to an Anthropic model, and the generated configuration enables only the OpenAI provider

#### Scenario: Invalid profile

- **WHEN** a profile references an unknown alias, an unknown role or a provider it does not allow
- **THEN** validation fails with the file and the key, and `ai-agent use` refuses it

### Requirement: Reviewer independence in hybrid mode

When both providers are available in `hybrid`, the resolved reviewer provider SHALL differ from the provider of the developer roles, and when a single provider is effective the manager SHALL report that independent review is degraded.

#### Scenario: One provider left

- **WHEN** Claude is unavailable in `hybrid`
- **THEN** `ai-agent status` shows `independent review: degraded`

### Requirement: Configuration layering

Manager settings SHALL be resolved as environment variables over the local ignored file over the shared defaults. Local overrides and runtime state SHALL NOT be tracked by Git. The tracked root `opencode.jsonc` SHALL carry a generated marker, and the manager SHALL NOT overwrite a file that lacks the marker.

#### Scenario: Foreign configuration exists

- **WHEN** `ai-agent install` finds an `opencode.jsonc` without the marker
- **THEN** it leaves the file unchanged and prints how to merge by hand

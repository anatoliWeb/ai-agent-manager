## ADDED Requirements

### Requirement: Optional advisor under user control

The AI Advisor SHALL be off by default, SHALL run only on an explicit user action, SHALL use any model that OpenCode lists and the active profile allows through OpenCode's own authentication, and SHALL NOT create API keys. Switching analytics or the advisor off SHALL NOT affect the manager, fallback, profiles or statistics collection.

#### Scenario: Disabled

- **WHEN** `advisor.enabled` is false and the user runs `ai-agent advisor analyze`
- **THEN** nothing runs and the command exits with code 2

#### Scenario: Unavailable model

- **WHEN** the chosen model is not listed by OpenCode or not allowed by the profile
- **THEN** the action is refused with the reason and nothing is sent

### Requirement: Minimal data to the model

The advisor SHALL send a model only aggregated statistics, the active profile name and allowed providers, role assignments and the list of allowed available models, built field by field. It SHALL NOT send project code, file contents, session prompts or responses, notes, environment values or secrets, and SHALL run the model in an empty directory with every tool denied.

#### Scenario: Planted secret

- **WHEN** a note or a task id contains a key-like string or a path
- **THEN** it does not appear in the payload or the prompt

### Requirement: Structured, confirmed, reversible changes

A model SHALL only propose changes of type `assign-role`; anything else SHALL be dropped. Before apply the manager SHALL check the fields, the alias and model availability and the profile limits, show old and new values, require confirmation, refuse while agents are active unless allowed explicitly, back up the local settings, apply through the same code as `ai-agent assign`, validate and restore the backup when validation fails. A rollback SHALL restore the previous role values once.

#### Scenario: Apply with confirmation

- **WHEN** the user applies a pending proposal with `--yes`
- **THEN** a backup exists, the role assignment changes through the normal mechanism, validation passes and the proposal is marked applied

#### Scenario: Rollback after a later change

- **WHEN** the role was changed again after the proposal was applied
- **THEN** the rollback is refused and nothing changes

### Requirement: Separate accounting of advisor tokens

Tokens used by the advisor SHALL be recorded as `kind: advisor` statistics records when statistics are on, shown on their own line and excluded from task analytics. When statistics are off nothing SHALL be recorded.

#### Scenario: Statistics off

- **WHEN** `AI_STATS=0` and the advisor runs
- **THEN** no record is written and the result says the usage was not recorded

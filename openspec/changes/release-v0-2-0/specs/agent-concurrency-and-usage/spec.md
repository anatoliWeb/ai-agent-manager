## MODIFIED Requirements

### Requirement: Minimal usage statistics from OpenCode metadata

Collection SHALL be on by default and SHALL stop when `AI_STATS=0` or the user override `stats.enabled=false` is set. Per completed assistant message the system SHALL record the provider, model, agent, project, session, the tokens that OpenCode reports and the duration; per event it SHALL record retries, errors and model switches.

#### Scenario: One message emitted several times

- **WHEN** OpenCode emits the same assistant message three times, or two processes see it
- **THEN** exactly one record is written, with the final token counts

#### Scenario: Statistics disabled

- **WHEN** `AI_STATS=0` is set
- **THEN** no new record is written and no AI analysis is started, earlier records stay readable until retention or `stats clear --yes`, and `ai-agent stats` says that collection is off

#### Scenario: Default

- **WHEN** no variable and no override mentions statistics
- **THEN** records are written

### Requirement: Simple command line access without a server

`ai-agent stats` SHALL show the aggregated data for a period with filters and offer `export`, `prune` and `clear --yes`; `ai-agent slots` SHALL show the active agents, the queue and the leases; `ai-agent assign <role> <alias>` SHALL pin a role to a model alias that the active profile allows, and `--clear` SHALL remove the pinning. The command line SHALL need no server; the web panel is an optional component.

#### Scenario: Forbidden provider assignment

- **WHEN** the user assigns a Claude alias to a role while the active profile allows only GPT
- **THEN** the command fails with exit code 2 and changes nothing

#### Scenario: Profile switch that conflicts with an assignment

- **WHEN** the user switches to a profile that does not allow a manually assigned alias
- **THEN** `use` fails with exit code 2 and the local profile stays unchanged

## ADDED Requirements

### Requirement: Records are unique and filterable

Each statistics record SHALL carry an id derived from the OpenCode message, retry or switch, so that a replayed event or a second process never counts twice. The data SHALL be groupable by provider, model, agent, project, session, task, day and kind, filterable by period and by those fields, and exportable as JSON or CSV. The task id SHALL be stored only when the supervisor knows it.

#### Scenario: Export

- **WHEN** the user runs `ai-agent stats export --format csv --by agent`
- **THEN** a CSV table with one row per agent is printed and a value that OpenCode did not report is an empty cell

#### Scenario: No task link

- **WHEN** no record has a task id
- **THEN** grouping by task shows `unknown` and the panel marks the task link as not available

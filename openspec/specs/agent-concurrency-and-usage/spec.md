# agent-concurrency-and-usage Specification

## Purpose

Keep the number of simultaneously active agents bounded, prevent two agents from editing the same file at once, and offer minimal factual usage statistics, without a server, a database or any cost accounting.

## Requirements

### Requirement: Bounded number of active agents

The system SHALL limit the agents that are active at the same time, including the coordinator, to `AI_MAX_AGENTS` (default 5, range 1 to 10). A subagent start above the limit SHALL wait in a first-in-first-out queue instead of failing at once.

#### Scenario: Third subagent with a limit of three

- **WHEN** the limit is 3 and the coordinator starts three subagents at once
- **THEN** the first two subagents start at once (the coordinator is the third active agent) and the third starts only after one of them has ended

#### Scenario: Several coordinators

- **WHEN** the user starts more than one coordinator in the same repository
- **THEN** each coordinator is admitted, so the count can exceed the limit by the number of extra coordinators, and the subagents of all of them share the limit

### Requirement: Bounded wait and guaranteed release

A waiting subagent start SHALL fail with a readable message after `AI_AGENT_QUEUE_SECONDS`, and a slot SHALL never stay occupied after its owner is gone.

#### Scenario: Queue timeout

- **WHEN** no slot is freed within the queue time
- **THEN** the task call fails with a message that names the limit and the model can retry later

#### Scenario: Slot release

- **WHEN** a task ends successfully, ends with an error, or its parent session becomes idle or is deleted
- **THEN** its slot is released, a wait of that parent is cancelled, and a dead or stale entry does not hold a slot

### Requirement: Protection against concurrent edits

An agent that edits a file inside the repository (`edit`, `write`, `apply_patch`) SHALL hold a lease on it, and another agent that edits the same file SHALL wait for the lease for a bounded time and then receive an error that names the holder. `AI_FILE_LEASES=0` SHALL switch the protection off.

#### Scenario: Two agents edit one file

- **WHEN** two subagents edit the same file in parallel
- **THEN** the second edit does not run until the first agent finishes, or fails with an error naming the first agent, and the file stays valid

#### Scenario: Lease release and aliases

- **WHEN** the holder session becomes idle, `AI_LEASE_SECONDS` pass, the holder is dead, or the parent delegates a task
- **THEN** the lease is released; a symbolic link to a file shares the lease of the file, and paths outside the repository need no lease

#### Scenario: A multi-file patch fails

- **WHEN** one file of a patch stays held until the shared deadline
- **THEN** the leases that this call created are released again

### Requirement: Minimal usage statistics from OpenCode metadata

Only the environment variable `AI_STATS=1` SHALL enable collection. Per completed assistant message the system SHALL record the provider, model, agent, project, session, the input, output, cached and reasoning tokens that OpenCode reports, and the duration; per event it SHALL record retries, errors (class and status) and model switches.

#### Scenario: One message emitted several times

- **WHEN** OpenCode emits the same assistant message three times
- **THEN** exactly one record is written, with the final token counts

#### Scenario: Statistics disabled

- **WHEN** `AI_STATS` is not set, even if a local settings file says enabled
- **THEN** no statistics record or file is created and `ai-agent stats` says that nothing is collected

### Requirement: Only factual, bounded statistics

The statistics SHALL NOT contain cost, prices, prompts, responses, headers or file contents, SHALL NOT invent a value that OpenCode did not report, and SHALL be limited by `AI_STATS_RETENTION_DAYS` and `AI_STATS_MAX_MB`.

#### Scenario: Missing and forbidden fields

- **WHEN** a record has no reasoning tokens and the source carries a cost field
- **THEN** the record has no reasoning field and no cost field, and the table shows `-` instead of zero

#### Scenario: Limits

- **WHEN** records are older than the retention or the file exceeds the size limit
- **THEN** old records are removed first, concurrent appends lose no newer record, and an invalid limit value falls back to the default instead of deleting data

### Requirement: Simple command line access without a server

`ai-agent stats` SHALL show the aggregated data by provider, model, agent, project, session, day or kind for a period, and offer `prune` and `clear --yes`; `ai-agent slots` SHALL show the active agents, the queue and the leases; `ai-agent assign <role> <alias>` SHALL pin a role to a model alias that the active profile allows, and `--clear` SHALL remove the pinning. No server, web panel or extra database SHALL be added.

#### Scenario: Forbidden provider assignment

- **WHEN** the user assigns a Claude alias to a role while the active profile allows only GPT
- **THEN** the command fails with exit code 2 and changes nothing

#### Scenario: Profile switch that conflicts with an assignment

- **WHEN** the user switches to a profile that does not allow a manually assigned alias
- **THEN** `use` fails with exit code 2 and the local profile stays unchanged

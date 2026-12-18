## ADDED Requirements

### Requirement: Explicit task outcomes

A task SHALL count as accepted, rejected, failed or abandoned only when a user or a coordinator records it explicitly with `ai-agent task`. The end of an AI answer SHALL NOT count as success. Outcome, test and review records SHALL be stored in an ignored local ledger with the retention and size limits of the statistics, and SHALL NOT be written when statistics or analytics are off.

#### Scenario: Answer without acceptance

- **WHEN** a model finishes its answers for a task and nobody records a result
- **THEN** the task is open and is not counted in any success rate

#### Scenario: Statistics off

- **WHEN** `stats.enabled` is false and the user runs `ai-agent task accept T1`
- **THEN** the command exits with code 2, explains why, and no ledger file is created

### Requirement: Reliable performance figures

The analytics SHALL report task counts, success rate, retries, provider failures, fallbacks, test and review results, mean and median time, all token kinds, and tokens and time per accepted task, grouped by model, agent, provider, type or day and filterable by period. A figure that is not recorded SHALL stay empty, and no success rate SHALL be computed below the minimum sample.

#### Scenario: Not enough data

- **WHEN** a model has fewer decided tasks than the minimum sample
- **THEN** its success rate is empty and the status is `insufficient_data`

#### Scenario: Mixed models

- **WHEN** no model produced at least 60 percent of the messages of a task
- **THEN** the task counts in the totals but not in a per-model success rate

### Requirement: Deterministic recommendations

The manager SHALL propose another model for a role only when it is allowed by the profile and available, both models have enough comparable decided tasks, the candidate is not worse in success rate, retries and fixes, and it saves at least 10 percent of tokens or time per accepted task. A recommendation SHALL state the reason, expected effects, sample size and confidence, and SHALL NOT use money.

#### Scenario: Cheaper but weaker

- **WHEN** a candidate uses fewer tokens but has a lower success rate
- **THEN** no recommendation is made

### Requirement: Savings simulator

The manager SHALL compare two models with deterministic arithmetic over their history and SHALL show actual figures separately from a forecast for a given number of tasks. With fewer comparable decided tasks than the minimum on either side it SHALL show `insufficient_data` and no saving.

#### Scenario: Forecast

- **WHEN** the user compares two models for 40 tasks and both have enough history
- **THEN** the actual block shows historical means and the forecast block shows token, time and success rate differences labelled as a forecast

# Task analytics

Українська: [uk/analytics.md](uk/analytics.md)

Statistics ([statistics.md](statistics.md)) count messages. Analytics answer a different question: which model finished tasks that someone accepted, with how many tokens, how much time and how many retries. It needs the outcome of a task, and only a person can give it.

The end of an AI answer is never a successful task. A task counts as accepted, rejected, failed or abandoned only when someone says so explicitly. Analytics read the records that already exist; they call no AI, write nothing in the background and keep no cost accounting.

## Switch on and off

- `analytics.enabled` (`AI_ANALYTICS`) is on by default. `AI_ANALYTICS=0` or `ai-agent config set analytics.enabled false` switches it off. `AI_ANALYTICS` with a false value locks the key off ([configuration.md](configuration.md#locks)).
- Task analytics also need statistics (`stats.enabled`). When either is off, the `task` commands refuse with exit code 2 and write nothing, and `analytics` prints that it is disabled and the reason.
- Switching analytics off never touches the manager, fallback, profiles or the collection of statistics.

## Record the outcome of a task

The ledger is `.opencode/runtime/outcomes.jsonl`. It follows the same retention and size limits as `stats.jsonl` (`stats.retentionDays`, `stats.maxMegabytes`), the same redaction, and Git ignores it. All commands need no AI. Every record has an id of the form `o:<kind>:<task>:<time>:<random>`; the random suffix means that two records of the same kind for the same task in the same millisecond are both kept, and only a replayed identical record is dropped.

```powershell
node scripts/ai/ai-agent.mjs task begin login-form --type feature --openspec add-login
node scripts/ai/ai-agent.mjs run
node scripts/ai/ai-agent.mjs task test login-form --passed --count 12
node scripts/ai/ai-agent.mjs task review login-form --changes --fixes 2
node scripts/ai/ai-agent.mjs task accept login-form --note "merged"
node scripts/ai/ai-agent.mjs task list
node scripts/ai/ai-agent.mjs task show login-form
```

| Command                                                   | What it records                                                                                            |
| --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `task begin <id> [--type <t>] [--openspec <ref>]`         | Starts a task (`task-start`) and makes it the current task of the project.                                 |
| `task end [<id>]`                                         | Clears the current task without a result.                                                                  |
| `task accept\|reject\|fail\|abandon <id> [--note <text>]` | The result of the task: `accepted`, `rejected`, `failed` or `abandoned`. The latest result of a task wins. |
| `task test <id> --passed\|--failed [--count N]`           | A test run (`test`).                                                                                       |
| `task review <id> --approved\|--changes [--fixes N]`      | A review verdict (`approved` or `changes_requested`) and the number of fixes after it.                     |
| `task list`, `task show <id>`                             | Lists the tasks, or shows one with its history.                                                            |

A task id has letters, digits, dot, underscore and dash, at most 64 characters. A result, `test` or `review` for a task that has no records is refused. The notes and the `type` and `openspec` texts are redacted and cut to 120 characters.

How a task is linked to statistics:

- Statistics records carry the field `task`. A supervised run sets it from `--task <id>`.
- `task begin` writes `.opencode/runtime/task-current.json`, and the plugin tags the statistics records that follow with that task until `task end` or a result clears it.
- There is one current task per project. Parallel tasks are not told apart: if two tasks run at the same time, their messages are attributed to the current one only.

## Outcomes of OpenSpec tasks

The orchestrator role file tells the coordinator to record the outcome of each OpenSpec task, because only the coordinator checks the acceptance criteria:

1. At the start of a task: `npm run ai-agent -- task begin <id> --openspec <change>/<task>` (the host's `ai-agent` package script; add `--type <kind>` when the work has a kind).
2. When known: `task test <id> --passed|--failed` and `task review <id> --approved|--changes`.
3. After the acceptance criteria of the task are checked against the working tree: `task accept <id>`, or `task reject <id>` / `task fail <id>` when they are not met.

A finished answer is never an acceptance, and the outcome files are never edited by hand. The orchestrator may run only these `task` commands of the package script; the reviewer reports a verdict and does not record anything.

What is reliable and what is not (measured on a real OpenCode session):

- Reliable: the tokens (input, output, reasoning, cache read, cache write) and the duration of each message come from what OpenCode reported; OpenCode reports no cost, so cost is never recorded. One message gives one record, and a replayed record is dropped by its id. The result, tests and review come from an explicit command. `AI_STATS=0` writes nothing, and the `task` commands then refuse.
- Reliable: failures. An expired login or a failed OAuth refresh (`token refresh failed`, `refresh token is invalid`, `invalid_grant`) produces an `error` record of class `auth` without tokens, and a rate-limited free model that OpenCode keeps retrying produces one `retry` record per attempt; they are counted as provider errors and retries of the current task and are never mixed up with a result.
- Not reliable: the link to OpenSpec is the text you give in `--openspec`. The manager does not read or tick `tasks.md`.
- Not reliable: there is one current task per project. If two tasks run in parallel, the messages go to the current one. A task during which several providers were tried also counts their failed attempts.
- Not reliable: the time of a task is the sum of the durations of its messages, not the time between the start and the result. Cache reads are counted in the tokens of a task, so a task that reuses a large cached prompt looks larger than its input and output alone.
- Not reliable for decisions: a rate from fewer than 5 decided tasks. It is shown as "Not enough data".

## What counts as success

- A task is decided when it has a result (accepted, rejected, failed or abandoned). A task without a result is open and is not counted in rates.
- The success rate is `accepted / decided`, in percent with one decimal.
- A task is attributed to the (agent, model, provider) that wrote most of its messages. If no single combination has at least 60 percent of the messages, the task is `mixed`. A mixed task counts in the totals but is left out of per-model rates.
- Tokens and time are the sums of what OpenCode reported for the task messages. Nothing is estimated: a value that was not reported is shown as `-`.
- Tests and reviews are shown next to the rate. They do not change the rate.

## Minimum sample and "Not enough data"

A rate is never computed below the minimum sample: 5 decided tasks by default. A row with fewer decided tasks shows "Not enough data" (the Ukrainian output says "Недостатньо даних") instead of a percentage. Totals follow the same rule.

## Read

```powershell
node scripts/ai/ai-agent.mjs analytics
node scripts/ai/ai-agent.mjs analytics --by agent --since 30d
node scripts/ai/ai-agent.mjs analytics --by type --model <model>
node scripts/ai/ai-agent.mjs analytics --json
```

- `--by model|agent|provider|type|day` groups the rows (default `model`).
- `--since` and `--until` take `24h`, `7d`, `YYYY-MM-DD` and the like. Without `--since` the period is the statistics retention period.
- `--agent`, `--model`, `--provider` and `--type <value>` filter the tasks.
- The columns are: tasks, decided, accepted, rejected, failed, abandoned, open, mixed, success, tokens per accepted task, time per accepted task, retries, provider errors, fallbacks, tests and reviews, and a totals row.
- The tokens that the AI Advisor uses are counted on their own line and never mixed into the task rows ([advisor.md](advisor.md)).

## Recommendations

```powershell
node scripts/ai/ai-agent.mjs analytics recommend
```

Recommendations are deterministic and call no AI. For each active role, the manager compares the current model with every other model alias that the active profile allows for that role (the same check as `ai-agent assign`), whose provider is enabled, not blocked and listed by OpenCode. The comparison uses only decided, not mixed tasks of the same role and the same task type.

A candidate is recommended only when all of these hold:

- both sides have at least the minimum sample of decided tasks;
- the success rate of the candidate is not lower than the current one;
- retries per task and fixes after review are not higher;
- the candidate saves at least 10 percent of tokens per accepted task or of time per accepted task.

A weaker model is never recommended only because it uses fewer tokens. The confidence is `low` below 10 decided tasks on either side, `medium` from 10 to 29 and `high` from 30. Without enough data the command prints "Not enough data to recommend a change". A candidate that is not recommended is listed with the reason (for example a lower success rate, more retries, not listed by OpenCode, or a saving below 10 percent).

A recommendation is a proposal. Nothing changes until you apply it: with `ai-agent assign <role> <alias>` by hand, or as an AI Advisor proposal that you preview, confirm and can roll back ([advisor.md](advisor.md)).

## Simulator

```powershell
node scripts/ai/ai-agent.mjs analytics simulate --agent developer --from <alias> --to <alias> --tasks 20
```

The simulator compares two aliases for one role. It prints the actual figures from your history first. Then it prints a forecast: the mean per task times the number of tasks you asked for (`--tasks`). The forecast is labelled as a forecast, because it is an extrapolation and not a measurement. Below the minimum sample on either side it prints that there is not enough data and shows no saving. It shows no money and no subscription cost.

## Web panel

The Analytics page of the panel shows the same table, charts (tokens by day, success rate by model, time, retries and a comparison of two models) and the same "Not enough data" rule. It records nothing: outcomes are entered with the `task` commands ([web-panel.md](web-panel.md)).

## Privacy

The ledger holds task ids, results, notes you typed (redacted and cut), test counts and review verdicts. It holds no prompts, responses, code or file contents. It stays on this computer in `.opencode/runtime/`, which Git ignores. Statistics rules: [statistics.md](statistics.md).

## Boundaries

- One manager instance serves one project. There is no central panel for several projects and no shared statistics between projects.
- Nothing is optimized automatically. Every recommendation is a proposal that you confirm.
- There is no cost or subscription accounting.

# Statistics

Українська: [uk/statistics.md](uk/statistics.md)

The manager keeps a small record of what OpenCode reports about each message. The records answer questions such as which model an agent used, how many tokens a day took and how often a provider failed. They are local: they stay in `.opencode/runtime/stats.jsonl`, which Git ignores, and nothing is sent anywhere.

## Switch on and off

Statistics are on by default in v0.2.0 (in v0.1.0 they needed `AI_STATS=1`).

- `AI_STATS=0` switches them off for the shell or CI job and locks the key `stats.enabled` off: neither `config set` nor the web panel can switch it on while the variable has a false value.
- `ai-agent config set stats.enabled false` switches them off for this computer (the override `stats.enabled=false`).
- A value of `stats.enabled` in `defaults.json` is ignored.

When statistics are off, no new records are written, and `ai-agent stats` says that statistics are disabled and why (it still shows the records that are stored). The task commands and the analytics need statistics ([analytics.md](analytics.md)). Records that already exist stay until the retention period ends or `stats clear --yes`. Layers and locks: [configuration.md](configuration.md#settings-layers).

## What is recorded

Every record has a time and a kind. The kinds are `message`, `retry`, `error` and `switch`. A record may carry:

- the project (the name of the project directory, not a path);
- the session ids;
- the agent (role), the provider and the model;
- token counts: input, output, cache read, cache write and reasoning, only when OpenCode returned them;
- the duration of a message;
- the retry number;
- the error class and status;
- the model pair of a switch (from and to);
- `task`: the `--task` id of a supervised run, only when the supervisor knows it;
- `id`: the key used for deduplication (see below).

No value is invented. A field that OpenCode did not report stays missing and is shown as `-` in the table and as unavailable in the web panel, not as 0. The field `retryAfterMs` is not stored.

Text fields (for example an error message) are redacted and cut to 120 characters.

## What is never recorded

Cost, prices, subscriptions, prompts, responses, headers and file contents. This is a rule of the repository: statistics never record them, and a feature that needs them is not added.

## What a real session reports

Checked on OpenCode 1.18.3 with a free model (Lite mode, `opencode run` with the plugin loaded):

- A message that finished gives one `message` record with `tokens.input`, `tokens.output`, `tokens.reasoning`, `tokens.cacheRead`, `tokens.cacheWrite` and `durationMs`. Cache tokens are not part of `input`; a prompt that is read from the cache shows a small `input` and a large `cacheRead`.
- A failed request gives an `error` record with the class (for example `auth` for an expired key, an expired login or a failed OAuth refresh such as `token refresh failed`, `refresh token is invalid` or `invalid_grant`) and `durationMs`, and no tokens (an error carries no token counts). The HTTP status is stored only when OpenCode reported one. A rate-limited request that OpenCode retries gives one `retry` record per attempt.
- OpenCode reports no cost. Nothing about cost is stored. A value that was not reported is shown as `-` in the table and as an empty cell in CSV, never as zero.
- Every record of a run carries `task` while a task is current ([analytics.md](analytics.md)).

## Deduplication

A record may carry an `id`:

| Record                 | `id`                                  |
| ---------------------- | ------------------------------------- |
| a message and an error | `m:<messageId>`                       |
| a retry                | `r:<sessionId>:<messageId>:<attempt>` |
| a switch               | `s:<sessionId>:<at>`                  |

`recordUsage` skips a record whose `id` already exists in the last 512 KiB of the file, and `readStats` drops duplicate ids when it reads. So a replayed event or a second process never counts a message twice.

## Read

```powershell
node scripts/ai/ai-agent.mjs stats
node scripts/ai/ai-agent.mjs stats --by agent --since 7d
node scripts/ai/ai-agent.mjs stats --by day --since 2026-12-01
```

- `--since 24h|7d|YYYY-MM-DD` and `--until <the same forms>` limit the period. Without `--since` the period is the retention period. `--until` earlier than `--since` is an error.
- `--by` groups the table. The groups are `provider`, `model` (default), `agent`, `project`, `session`, `day`, `kind` and `task`.
- Filters: `--project`, `--agent`, `--model`, `--provider`, `--session` and `--task <value>`. The header of the output lists the filters in use. `--by task` needs records that carry a task id (only supervised runs with `--task`, and tasks started with `task begin`); otherwise the output says that the task link is unavailable.
- Tokens that the AI Advisor used are stored as records of the kind `advisor`. They are not in the rows: a separate line "advisor usage" shows the calls and tokens ([advisor.md](advisor.md)).
- The table has the columns `key`, `msgs`, `input`, `output`, `reasoning`, `cache read`, `cache write`, `time`, `retries`, `errors`, `switches` and a totals row.
- An invalid `--by` or `--since` gives exit code 2.

The same data is on the Statistics page of the web panel ([web-panel.md](web-panel.md)).

## Export

```powershell
node scripts/ai/ai-agent.mjs stats export --format json
node scripts/ai/ai-agent.mjs stats export --format csv --since 7d --by agent > stats.csv
```

`stats export --format json|csv [--since ...] [--until ...] [--by ...] [filters]` writes to standard output (the default format is `json`; an unknown format is an error with exit code 2). The web API has the same data (`GET /api/stats/export`).

CSV is written with the columns `key`, `messages`, `input`, `output`, `reasoning`, `cacheRead`, `cacheWrite`, `durationMs`, `avgDurationMs`, `retries`, `errors` and `switches`, with `\r\n` between rows. A text cell that starts with `=`, `+`, `-`, `@`, a tab or a carriage return gets a leading quote character (`'`), so that a spreadsheet does not run it as a formula. Cells with a comma, a double quote or a line break are quoted in the usual way.

When two providers report the same model name, the rows of `--by model` use the keys `<provider>/<model>`, so that the two are not added together.

## Retention and size

- `AI_STATS_RETENTION_DAYS` (key `stats.retentionDays`, default 30, 1-3650) is the age limit.
- `AI_STATS_MAX_MB` (key `stats.maxMegabytes`, default 5, 0.1-500) is the size limit. When the file is larger, the newest records are kept up to 80% of the limit.
- `stats prune` applies the limits now. `stats clear --yes` deletes the file (without `--yes` it prints what it would delete and ends with exit code 2).

## Who writes the records

The OpenCode plugin writes assistant messages that have `time.completed` (one per message id), retries from `session.status` and errors from messages. The supervisor writes model switches. Collection works in both modes (`lite` and `supervised`).

Not covered: messages the plugin did not see (OpenCode not running, plugin not loaded), and an error message without `time.completed`.

## Privacy

Statistics are local. The file is in the runtime folder, which is not committed. The export and the panel return the same fields as the file. More: [security.md](security.md).

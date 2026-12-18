# AI Advisor

Українська: [uk/advisor.md](uk/advisor.md)

The AI Advisor is an optional helper that turns the numbers of [analytics.md](analytics.md) into proposals for the model assignment of roles. It is off by default. It never runs in the background: it runs only when you type a command or click a button. Every change is a proposal that you preview, confirm, apply and can roll back. The advisor changes nothing by itself.

## Enable

The advisor needs two keys. Both must be on:

- `analytics.enabled` (`AI_ANALYTICS`), on by default;
- `advisor.enabled` (`AI_ADVISOR_ENABLED`), off by default.

```powershell
node scripts/ai/ai-agent.mjs config set advisor.enabled true
```

If a key is off, the commands `analyze`, `recommend`, `propose`, `preview` and `apply` refuse with exit code 2 and say which key to switch on. Reading and undoing still work when the advisor is off: `list`, `show`, `reject` and `rollback` need neither key, so you can always inspect and roll back a proposal that was applied earlier.

The AI actions `analyze` and `recommend` also need statistics (`stats.enabled`): with statistics off they are refused with the code `stats-disabled`, because the model has nothing current to analyse. The deterministic `propose` and reading proposals keep working when statistics are off (they use the records that are already stored). `AI_ADVISOR_ENABLED` or `AI_ANALYTICS` with a false value locks the key off; `config set` and the panel cannot switch it on ([configuration.md](configuration.md#locks)). Switching the advisor off never touches the manager, fallback, profiles or the collection of statistics.

## Choose the model

The advisor uses OpenCode's own login and providers. The manager stores no key and calls no provider API. The model must satisfy all of these:

- OpenCode lists it (`opencode models`);
- its provider is allowed by the active profile, enabled and not blocked;
- the id has the form `provider/model`.

Choose it for one request with `--model <provider/model>`, or store it as the setting `advisor.model` (`AI_ADVISOR_MODEL`):

```powershell
node scripts/ai/ai-agent.mjs config set advisor.model <provider>/<model>
```

With no model chosen, an AI action stops with the message that no advisor model is chosen. If OpenCode does not list its models, no AI action runs.

## Actions

| Command                                     | What it does                                                                                                         |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `advisor analyze [--model <p/m>]`           | Asks the model for a text analysis of the aggregated numbers. Proposes no change. Calls the model.                   |
| `advisor recommend [--model <p/m>]`         | Asks the model for structured changes and stores them as a proposal. Calls the model.                                |
| `advisor propose`                           | Turns the deterministic recommendations of [analytics.md](analytics.md#recommendations) into a proposal. No AI call. |
| `advisor list`, `advisor show <id>`         | Lists the stored proposals, or shows one.                                                                            |
| `advisor preview <id>`                      | Shows the old and the new values and the expected effect. Changes nothing.                                           |
| `advisor apply <id> --yes [--allow-active]` | Applies a proposal.                                                                                                  |
| `advisor reject <id>`                       | Marks a pending proposal as rejected.                                                                                |
| `advisor rollback <id> --yes`               | Restores the values from before the proposal was applied.                                                            |

The comparison of two models is the deterministic simulator: `ai-agent analytics simulate` and the "Compare two models" block of the panel. It calls no AI.

## What is sent to the model

The model receives an allowlisted payload and nothing else:

- the aggregate rows of analytics, grouped by model and by agent: counts of tasks and results, success rate, tokens, time, retries, provider errors, fallbacks, test counts and review counts;
- the name of the active profile and its allowed providers;
- the role to alias assignments and whether each one is a profile value or a manual assignment;
- the allowed models: alias, provider, model id, tier and whether it is available now;
- the deterministic recommendations (roles, aliases, confidence, sample sizes and expected effects).

It never receives code, file contents, prompts or responses of sessions, your notes, task ids that look like paths, environment values or secrets. A test checks the payload against a list of forbidden content. A name that does not look safe is replaced by a placeholder and counted as withheld.

How the model is run: a non-interactive OpenCode call (`opencode run --format json -m <model> --agent ai-advisor`) in an empty temporary directory, so that it can read nothing of the project. The call is isolated from your own OpenCode setup:

- it has its own config directory inside the temporary folder and a minimal config file, so your global OpenCode config, your plugins and your global settings are not loaded;
- it runs a dedicated agent `ai-advisor` that has no tools and denies every permission;
- the environment drops the variables `AI_*` of the manager and the variables that point OpenCode at another config (`OPENCODE_CONFIG`, `OPENCODE_CONFIG_DIR`, `OPENCODE_CONFIG_CONTENT`, `OPENCODE_PERMISSION`, `XDG_CONFIG_HOME` and similar), and switches off auto-update, sharing and the import of other tools' settings;
- credentials in the OpenCode auth store still work, so a model of a provider you have logged in to answers as usual;
- a custom provider that is defined only in your global OpenCode config is not visible to the advisor, so a model of such a provider cannot be used. The advisor has no user setting to add extra provider config.

The call stops after 120 seconds, and Ctrl+C cancels it (under WSL the process inside WSL is stopped too). The output is limited to 1 MiB. The prompt asks for JSON only. The temporary directory is deleted afterwards.

## Proposals

A proposal is stored in `.opencode/runtime/advisor/proposals/<id>.json`, which Git ignores. It has a source (`deterministic` or `ai`), the model when the source is `ai`, a summary, a status (`pending`, `applied`, `rejected` or `rolled-back`) and a list of changes.

The only change type in this release is `assign-role`: the same effect as `ai-agent assign <role> <alias>`. Anything else in an AI answer is dropped and listed as rejected with the reason. A change is also dropped when the role is unknown, the alias is unknown, the model is not listed by OpenCode, or the active profile does not allow the alias.

## Preview, apply and roll back

```powershell
node scripts/ai/ai-agent.mjs advisor propose
node scripts/ai/ai-agent.mjs advisor list
node scripts/ai/ai-agent.mjs advisor preview <id>
node scripts/ai/ai-agent.mjs advisor apply <id> --yes
node scripts/ai/ai-agent.mjs advisor rollback <id> --yes
```

`apply` goes through these checks in order:

1. the proposal is pending, and its change types and fields are supported; the variable `AI_ROLE_OVERRIDES` must not be set in the environment, because it would override the role assignments that `apply` writes (the code is `env-override`; unset the variable first);
2. the alias exists and its model is available (listed by OpenCode);
3. the active profile allows it (the same validation as `assign`);
4. it shows the old and new values and the expected result;
5. it needs explicit confirmation: `--yes` (the panel asks in a dialog). Without it the command prints the preview and exits with code 2;
6. it refuses while agents or a supervised run are active, unless you add `--allow-active`. The change then affects new launches only; running sessions keep their model;
7. it backs up `.opencode/local.json` under `.opencode/runtime/backups/advisor-<stamp>/` (the newest 5 are kept);
8. it applies the change through the same code as `assign` (the local file and a regenerated overlay);
9. it validates the registry. On any failure (a failed write, a failed assignment, a failed validation, an unexpected error) it restores the backup and reports `validation-failed` or `apply-failed`. If even the backup cannot be written, nothing is changed.

The restore puts back only the role keys that the proposal changed (`roleOverrides` of those roles in `.opencode/local.json`); other settings in the file, including changes you made in the meantime, are kept. A failed `rollback` is restored the same way.

`rollback` restores the saved values and regenerates the overlay. A proposal can be rolled back once. It is refused when a role was assigned again after the proposal was applied, so that your later choice is not overwritten.

## Token accounting

The tokens that the advisor uses are stored as statistics records of the kind `advisor` (provider, model, tokens, duration) when `stats.enabled` is true. They are excluded from the task analytics and shown on a line of their own ("advisor usage (not part of the rows above)"). Tokens that OpenCode did not report are shown as unavailable. When statistics are off, nothing is recorded and the command says so. No cost is computed.

## Web panel

The AI Advisor page shows the recommendations, the simulator, the AI actions (Analyze and Recommend, with a confirmation that names the model), the proposals with preview, apply, reject and rollback, and the advisor token use. When the advisor is off the page says so and shows how to switch it on. Nothing runs until you click ([web-panel.md](web-panel.md)).

## Privacy and boundaries

- The advisor sends data only on your action, only to the model you chose, and only the payload described above.
- One manager instance serves one project. There is no central panel for several projects.
- No automatic optimization: every change is a proposal that you confirm.
- There is no cost or subscription accounting.
